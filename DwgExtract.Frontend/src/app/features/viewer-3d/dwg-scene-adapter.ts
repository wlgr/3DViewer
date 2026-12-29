import {
  ComponentDto,
  DrawingScene,
  FigureAssignment,
  LayerRole,
  LineDto,
  NODE_FIGURE,
  OMIT_FIGURE,
  OUTLINE_FIGURE,
  Point2,
} from '../../core/models/drawing.models';
import {
  DiagramArrow2D,
  DiagramImage2D,
  DiagramPoint,
  DiagramRect,
  DiagramRotation3d,
  DiagramScene2D,
  GROUND_POSITION_3D,
} from '../../shared/diagram-3d/diagram-svg.models';
import { figureOf, lineLabelTagsOf, roleOfLayer, roleOfLine } from '../assign/assignment-state';
import { collectLineLabels, labeledLines, LineLabel, PlanStroke, planTextWithoutDiameter } from './line-labels';
import { attachToNozzles, bridgeThroughVoid, closeSmallGaps, ComponentBox, cutAtSolids, NozzleBox, PipePolyline, reachSolids, splitAtNodes, withoutOverlappedPipes } from './dwg-pipe-continuity';

/** Tamaño (px) que toma el componente mediano: el motor de SigcoNims está calibrado para íconos de ~40–80 px. */
export const MEDIAN_COMPONENT_PX = 40;
/** Grosor de las tuberías en px; con pxToMeters da el diámetro (el motor lo limita a 0,1–0,6 m). */
export const PIPE_STROKE_PX = 4;
/** Grosor de las líneas de señal o instrumento (el motor no baja de su diámetro mínimo). */
export const SIGNAL_STROKE_PX = 1.5;
/** Lado mínimo (px) de un componente, para que los símbolos degenerados (una línea) tengan un modelo visible. */
const MIN_COMPONENT_PX = 6;
/** Las siluetas más grandes que esto (× el componente mediano) son cajetines o marcos: no cuentan para el encuadre. */
const MAX_FRAMED_SIZE_FACTOR = 30;
/**
 * Largo máximo del tramo con que una tubería cruza un componente vacío (× el componente mediano). Un accesorio
 * (válvula, reductor, boquilla, brida) se cruza con un tramo corto; un equipo grande sin figura no se atraviesa: sus
 * tuberías terminan en su borde en vez de juntarse en el centro de su silueta.
 */
const MAX_BRIDGE_REACH_FACTOR = 3;

/** Escena 2D en el formato del motor 3D de SigcoNims, más lo que el motor no dibuja (siluetas y líneas planas). */
export interface AdaptedScene {
  diagram: DiagramScene2D;
  /** px por unidad del dibujo. */
  unitToPx: number;
  /** Componentes que se dibujan como silueta plana (elegido por el usuario o sin figura asignada). */
  outlines: ComponentDto[];
  /** Líneas sueltas y tuberías de capas con rol "línea": trazo plano sobre el suelo. */
  flatLines: LineDto[];
  /** Boquillas dibujadas sobre equipos con figura 3D, ya con su punto en el borde del equipo. */
  nozzles: NozzleBox[];
  /** Nodos del P&ID (componentes con la figura "Nodo"): su punto sobre la tubería, donde terminan las que llegan. */
  nodes: AdaptedNode[];
  /** Líneas quitadas por estar dibujadas encima de otra (id de la flecha que quedó → ids de las que cubre). */
  overlapped: ReadonlyMap<string, readonly string[]>;
  /** La flecha es una línea de señal o instrumento (no usa boquillas de proceso). */
  isSignal: (arrowId: string) => boolean;
  /** Convierte un punto del dibujo a px del motor. */
  toPx: (point: Point2) => DiagramPoint;
  counts: { modeled: number; outlined: number; omitted: number; unassigned: number; pipes: number };
}

export interface AdaptedNode {
  id: string;
  /** Nombre del nodo en el plano (su atributo, p. ej. "12-3.04A"), o el del bloque si no tiene. */
  name: string;
  /** Punto en px sobre el eje de la tubería. */
  point: DiagramPoint;
}

export interface AdaptOptions {
  /** Incluir los textos del plano como etiquetas. */
  includeTexts: boolean;
}

/**
 * Convierte la escena del DWG y la asignación de figuras en el modelo que consume el motor 3D:
 * - invierte Y (en el DWG crece hacia arriba; en el motor, como en un SVG, hacia abajo) y recentra en el origen;
 * - escala las unidades del dibujo para que el componente mediano mida {@link MEDIAN_COMPONENT_PX};
 * - cada componente con figura del catálogo es un equipo (`name` = id de la figura = ruta del .glb);
 * - cada tubería, y cada línea de una capa con rol "tubería", es una flecha sin punta;
 * - las tuberías cruzan los componentes sin volumen (omitidos, silueta, sin figura) y se cortan en los que tienen
 *   figura, para que lleguen a sus boquillas o a su superficie (ver dwg-pipe-continuity).
 */
export function adaptDrawingScene(scene: DrawingScene, assignment: FigureAssignment, options: AdaptOptions): AdaptedScene {
  const { min, max } = scene.source.extents;
  const unitToPx = computeUnitToPx(scene);
  const toPx = (p: Point2): DiagramPoint => ({ x: (p[0] - min[0]) * unitToPx, y: (max[1] - p[1]) * unitToPx });

  const images: DiagramImage2D[] = [];
  const outlines: ComponentDto[] = [];
  const counts = { modeled: 0, outlined: 0, omitted: 0, unassigned: 0, pipes: 0 };
  // Cajas que deciden la continuidad de las tuberías; las gigantes (cajetines, marcos) no cuentan
  const maxBoxPx = MEDIAN_COMPONENT_PX * MAX_FRAMED_SIZE_FACTOR;
  const voids: ComponentBox[] = [];
  const solids: ComponentBox[] = [];

  const byId = new Map(scene.components.map((c) => [c.id, c]));
  const hasVolume = (c: ComponentDto) => {
    const f = figureOf(c, assignment);
    return f !== null && f !== OMIT_FIGURE && f !== OUTLINE_FIGURE;
  };
  const nozzles: NozzleBox[] = [];
  const nodeBoxes: ComponentBox[] = [];

  for (const component of scene.components) {
    const figure = figureOf(component, assignment);
    const box = { id: component.id, rect: componentRect(component, toPx) };
    const counted = Math.max(box.rect.width, box.rect.height) <= maxBoxPx;
    if (figure === NODE_FIGURE) {
      // No es un equipo: no se atraviesa ni corta la tubería como uno; las tuberías terminan en su punto
      nodeBoxes.push(box);
      counts.modeled++;
    } else if (figure === OMIT_FIGURE || figure === null || figure === OUTLINE_FIGURE) {
      // Boquilla de un equipo con figura: las tuberías llegan al equipo por ella (ver attachToNozzles)
      const owner = component.nozzleOf ? byId.get(component.nozzleOf) : undefined;
      const nozzle = owner && component.nozzleDirection && hasVolume(owner) ? nozzleBox(component, owner, toPx) : null;
      if (nozzle) nozzles.push(nozzle);
      // Sin volumen en 3D: no corta la tubería
      else if (counted) voids.push(box);
      if (figure === OMIT_FIGURE) counts.omitted++;
      else {
        outlines.push(component);
        if (figure === null) counts.unassigned++;
        else counts.outlined++;
      }
    } else {
      images.push(componentImage(component, figure, box.rect, toPx));
      if (counted) solids.push(box);
      counts.modeled++;
    }
  }

  const roleOf = (layer: string): LayerRole => roleOfLayer(scene, assignment, layer);
  const pipes: PipePolyline[] = [];
  const signalIds = new Set<string>();
  // Con sentido conocido, la flecha tiene punta: su inicio es una salida del equipo y su fin una entrada
  const directedIds = new Set(scene.pipes.filter((p) => p.directed).map((p) => p.id));
  const flatLines: LineDto[] = [];
  for (const pipe of scene.pipes) {
    const role = roleOf(pipe.layer);
    if (role === 'hidden') continue;
    if (role === 'line') flatLines.push({ id: pipe.id, layer: pipe.layer, color: pipe.color, points: pipe.vertices, closed: false });
    else {
      pipes.push({ id: pipe.id, points: pipe.vertices.map(toPx), color: pipe.color });
      if (role === 'signal') signalIds.add(pipe.id);
    }
  }
  const isPipeRole = (role: LayerRole) => role === 'pipe' || role === 'signal';
  // Una polilínea cerrada o el dibujo de un símbolo (contorno de un equipo dibujado a mano) no es una tubería
  const candidates = scene.lines.filter((line) => isPipeRole(roleOf(line.layer)) && !line.closed && !line.symbolOutline);
  // Una línea punteada (su tipo de línea dice que no es tubería) solo es tubería si tiene su propio rótulo en el plano,
  // como LF-LY-201-3"; sin rótulo (p. ej. el empalme punteado de LY-121) se dibuja plana
  const dashed = new Set(candidates.filter((line) => !isPipeRole(roleOfLine(scene, assignment, line))).map((line) => line.id));
  const dashedLabels = dashed.size === 0 ? [] : collectLineLabels(scene.texts, scene.components, lineLabelTagsOf(assignment), toPx, unitToPx);
  const keptDashed =
    dashed.size === 0
      ? new Set<string>()
      : labeledLines(
          dashedLabels,
          candidates.map((line) => ({ id: line.id, layer: line.layer, points: line.points.map(toPx) })),
          dashed,
          (scene.source.gapTolerance / 4) * unitToPx,
          // El rótulo de un componente es primero de su propio dibujo (la salida de un pozo), no de una línea vecina
          ownStrokesOf(dashedLabels, byId, toPx),
        );
  for (const line of scene.lines) {
    const role = dashed.has(line.id) && keptDashed.has(line.id) ? roleOf(line.layer) : roleOfLine(scene, assignment, line);
    if (isPipeRole(role) && !line.closed && !line.symbolOutline) {
      pipes.push({ id: `L${line.id}`, points: line.points.map(toPx), color: line.color });
      if (role === 'signal') signalIds.add(`L${line.id}`);
    } else if (role !== 'hidden') flatLines.push(line);
  }

  // Primero se llevan a su equipo las que llegan a una boquilla dibujada, luego se cruza lo que no tiene volumen (sin
  // huecos) y por último se corta en lo que sí (para llegar a sus boquillas)
  const touchMargin = (scene.source.gapTolerance / 4) * unitToPx;
  const maxReach = MEDIAN_COMPONENT_PX * MAX_BRIDGE_REACH_FACTOR;
  // Las líneas sueltas pueden quedar a un paso de la red; las de Plant ya traen su conectividad
  // (y las que quedan a un paso de un equipo llegan a su borde)
  const looseLines = scene.pipes.length === 0;
  // Una línea dibujada encima de otra (copia o trazo contenido) no es otra tubería: se quita antes de armar la red
  const { pipes: single, coveredBy } = withoutOverlappedPipes(pipes);
  const overlapped = new Map<string, string[]>();
  coveredBy.forEach((keptId, droppedId) => overlapped.set(keptId, [...(overlapped.get(keptId) ?? []), droppedId]));
  const closed = looseLines
    ? reachSolids(closeSmallGaps(single, [...voids, ...solids, ...nodeBoxes], touchMargin, scene.source.gapTolerance * unitToPx), solids, touchMargin)
    : single;
  // Los nodos separan tuberías: se parten en ellos antes de llevarlas a sus equipos
  const { pipes: split, anchors } = splitAtNodes(closed, nodeBoxes, touchMargin);
  const nodes = anchors.map((anchor) => ({ id: anchor.id, name: nodeName(byId.get(anchor.id)!), point: anchor.point }));
  const attached = attachToNozzles(split, nozzles, touchMargin);
  // Solo se conecta a un equipo la tubería que termina en él. En Plant la tubería inteligente pasa de corrido por sus
  // válvulas en línea y se parte en ellas; en un plano de líneas sueltas la que cruza el símbolo sin terminar sigue de
  // largo (el visor la desvía alrededor del modelo, ver diagram-3d-pipe-bypass)
  const continuous = cutAtSolids(bridgeThroughVoid(attached, voids, solids, touchMargin, maxReach), solids, { cutPassing: !looseLines });
  const arrows = continuous
    .filter((p) => p.points.length >= 2)
    .map((p) => {
      const base = baseArrowId(p.id);
      return arrow(p.id, p.points, p.color, signalIds.has(base) ? SIGNAL_STROKE_PX : PIPE_STROKE_PX, directedIds.has(base));
    });
  counts.pipes = arrows.length;

  if (options.includeTexts) {
    const nameTags = lineLabelTagsOf(assignment).name;
    for (const text of scene.texts) {
      if (roleOf(text.layer) === 'hidden') continue;
      const center = toPx(text.position);
      images.push({
        id: `T${text.id}`,
        name: '',
        kind: 'text',
        rect: { x: center.x, y: center.y, width: 1, height: 1 },
        center,
        activeId: null,
        // El nombre de una línea sin su diámetro (LF-LY-218-4" → LF-LY-218)
        label: planTextWithoutDiameter(text, nameTags),
        value: '',
        position3d: GROUND_POSITION_3D,
      });
    }
  }

  const width = (max[0] - min[0]) * unitToPx;
  const height = (max[1] - min[1]) * unitToPx;
  return {
    diagram: {
      viewBox: { x: 0, y: 0, width, height },
      contentBounds: contentBounds(images, arrows, outlines, toPx, MEDIAN_COMPONENT_PX * MAX_FRAMED_SIZE_FACTOR),
      images,
      arrows,
      warnings: [],
    },
    unitToPx,
    outlines,
    flatLines,
    nozzles,
    nodes,
    overlapped,
    isSignal: (arrowId) => signalIds.has(baseArrowId(arrowId)),
    toPx,
    counts,
  };
}

/** Trazos rectos (px) del dibujo de cada componente que rotula una línea (p. ej. la salida de un pozo). */
function ownStrokesOf(labels: readonly LineLabel[], byId: ReadonlyMap<string, ComponentDto>, toPx: (p: Point2) => DiagramPoint): Map<string, PlanStroke[]> {
  const strokes = new Map<string, PlanStroke[]>();
  for (const label of labels) {
    const component = label.ownerIsComponent ? byId.get(label.ownerId) : undefined;
    if (!component || strokes.has(component.id)) continue;
    strokes.set(
      component.id,
      component.outline.segments.map(([x1, y1, x2, y2]): PlanStroke => [toPx([x1, y1]), toPx([x2, y2])]),
    );
  }
  return strokes;
}

/** Nombre de un nodo: su tag, el atributo con el nombre del bloque (p. ej. NODO = "12-3.04A"), el primero que tenga o el bloque. */
export function nodeName(component: Pick<ComponentDto, 'tag' | 'attributes' | 'symbol' | 'id'>): string {
  if (component.tag) return component.tag;
  const attributes = Object.entries(component.attributes ?? {}).filter(([, value]) => value.trim());
  const own = attributes.find(([key]) => key.toUpperCase() === (component.symbol ?? '').toUpperCase());
  return (own ?? attributes[0])?.[1].trim() ?? component.symbol ?? component.id;
}

/** Id de la tubería del DWG de una flecha: la continuidad agrega "#n" a los tramos que parte. */
export function baseArrowId(arrowId: string): string {
  return arrowId.replace(/(#\d+)+$/, '');
}

/**
 * Caja de una boquilla y su punto en el borde del equipo: el lado del equipo es el de la dirección de la boquilla y, a lo
 * largo de ese lado, la posición de la boquilla (acotada al lado).
 */
function nozzleBox(nozzle: ComponentDto, owner: ComponentDto, toPx: (p: Point2) => DiagramPoint): NozzleBox | null {
  const [dx, dy] = nozzle.nozzleDirection!;
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return null;
  const direction = { x: dx / length, y: -dy / length }; // Y del motor hacia abajo
  const rect = componentRect(owner, toPx);
  const center = toPx(nozzle.position);
  const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
  const attach =
    Math.abs(direction.x) >= Math.abs(direction.y)
      ? { x: direction.x > 0 ? rect.x + rect.width : rect.x, y: clamp(center.y, rect.y, rect.y + rect.height) }
      : { x: clamp(center.x, rect.x, rect.x + rect.width), y: direction.y > 0 ? rect.y + rect.height : rect.y };
  return { id: nozzle.id, ownerId: owner.id, rect: componentRect(nozzle, toPx), attach, direction };
}

/** px por unidad: el componente mediano mide MEDIAN_COMPONENT_PX; sin componentes, el dibujo mide 4000 px. */
export function computeUnitToPx(scene: DrawingScene): number {
  const sizes = scene.components.map((c) => c.size).filter((s) => s > 0).sort((a, b) => a - b);
  if (sizes.length > 0) return MEDIAN_COMPONENT_PX / sizes[Math.floor(sizes.length / 2)];
  const { min, max } = scene.source.extents;
  const span = Math.max(max[0] - min[0], max[1] - min[1]);
  return span > 0 ? 4000 / span : 1;
}

/**
 * Giro del DWG (radianes, antihorario con Y hacia arriba) como giro del motor (grados en sentido horario con Y hacia
 * abajo): al invertir Y, antihorario pasa a horario, así que los grados se conservan. Se redondea a 90°.
 */
export function toRotation3d(radians: number): DiagramRotation3d {
  const degrees = Math.round((radians * 180) / Math.PI / 90) * 90;
  return ((((degrees % 360) + 360) % 360) as DiagramRotation3d);
}

/**
 * Rectángulo que ocupa lo que se dibuja en 3D (equipos, tuberías y siluetas de tamaño normal), en px. Los extents del
 * DWG incluyen cajetines, notas y marcos alejados que dejarían el proceso pequeño en el encuadre.
 */
function contentBounds(
  images: DiagramImage2D[],
  arrows: DiagramArrow2D[],
  outlines: ComponentDto[],
  toPx: (p: Point2) => DiagramPoint,
  maxOutlinePx: number,
): DiagramRect | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (p: DiagramPoint) => {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  };
  images.filter((i) => i.kind === 'equipment').forEach((i) => {
    add({ x: i.rect.x, y: i.rect.y });
    add({ x: i.rect.x + i.rect.width, y: i.rect.y + i.rect.height });
  });
  arrows.forEach((a) => a.segments.forEach((s) => (add(s.from), add(s.to))));
  outlines.forEach((c) => {
    const a = toPx([c.bbox[0], c.bbox[1]]);
    const b = toPx([c.bbox[2], c.bbox[3]]);
    if (Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) <= maxOutlinePx) (add(a), add(b));
  });
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Caja del componente en px, centrada en su posición y con un lado mínimo. */
function componentRect(component: ComponentDto, toPx: (p: Point2) => DiagramPoint): DiagramRect {
  const [x0, y0, x1, y1] = component.bbox;
  const topLeft = toPx([x0, y1]);
  const bottomRight = toPx([x1, y0]);
  const center = toPx(component.position);
  const width = Math.max(bottomRight.x - topLeft.x, MIN_COMPONENT_PX);
  const height = Math.max(bottomRight.y - topLeft.y, MIN_COMPONENT_PX);
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

function componentImage(component: ComponentDto, figure: string, rect: DiagramRect, toPx: (p: Point2) => DiagramPoint): DiagramImage2D {
  return {
    id: component.id,
    name: figure,
    kind: 'equipment',
    rect,
    center: toPx(component.position),
    activeId: null,
    label: component.tag ?? '',
    value: '',
    position3d: GROUND_POSITION_3D,
    rotation3d: toRotation3d(component.rotation),
  };
}

function arrow(id: string, px: DiagramPoint[], color: string, strokeWidth: number, hasHead: boolean): DiagramArrow2D {
  return {
    id,
    segments: px.slice(1).map((to, i) => ({ type: 'line' as const, from: px[i], to })),
    start: px[0],
    end: px[px.length - 1],
    hasHead,
    color,
    strokeWidth,
    activeId: null,
  };
}
