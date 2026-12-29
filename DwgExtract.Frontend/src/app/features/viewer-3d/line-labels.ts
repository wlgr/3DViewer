import { ComponentDto, LineLabelTags, Point2, TextDto } from '../../core/models/drawing.models';
import { PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { normalizeTag } from '../assign/assignment-state';

/**
 * Rótulo de una línea en el plano: un bloque con un atributo de nombre de línea (p. ej. SEGMENT = "20-1.08.03") y,
 * opcionalmente, uno de diámetro (DIAMETER = '12"'). Puede ser un bloque sin geometría dibujado junto al tramo
 * (SEGMENTO) o un equipo que rotula la línea que sale de él (un pozo).
 */
export interface LineLabel {
  ownerId: string;
  name: string;
  size: string | null;
  /** Centro del rótulo en px (entre el texto del nombre y el del diámetro). */
  anchor: DiagramPoint;
  /** Dirección del texto en px (unitaria): el rótulo corre paralelo a su tramo. */
  direction: DiagramPoint;
  /** Altura del texto en px: da la escala de "junto al tramo". */
  height: number;
  /** El dueño es un componente del dibujo (p. ej. un pozo) y no un bloque de rótulo sin geometría. */
  ownerIsComponent: boolean;
}

/** Línea de una tubería 3D: su nombre y diámetro, de dónde salen y, si se heredaron, a través de qué equipo. */
export interface RunLine {
  name: string;
  size: string | null;
  labels: LineLabel[];
  /** Equipo en línea (p. ej. una válvula) a través del cual se heredó de la tubería vecina; null si es propio. */
  inheritedVia: string | null;
}

/** Proporción de ancho de un carácter respecto de su alto, para ubicar el centro de un texto a partir de su inicio. */
const CHAR_WIDTH_RATIO = 0.8;
/** Un rótulo está "junto al tramo" a menos de esto (× la altura del texto) de su eje. */
const MAX_DISTANCE_FACTOR = 3;
/** Ángulo máximo entre el texto y el tramo para considerarlos paralelos. */
const PARALLEL_COS = Math.cos((15 * Math.PI) / 180);

/**
 * Rótulos de línea del dibujo: se agrupan los textos de atributo por su bloque dueño y cada bloque que tenga un atributo
 * de nombre (según `tags`) es un rótulo. Un bloque con solo diámetro (p. ej. el SIZE de una válvula) no lo es.
 */
export function collectLineLabels(
  texts: readonly TextDto[],
  components: readonly Pick<ComponentDto, 'id'>[],
  tags: LineLabelTags,
  toPx: (p: Point2) => DiagramPoint,
  unitToPx: number,
): LineLabel[] {
  const nameTags = new Set(tags.name.map(normalizeTag));
  const sizeTags = new Set(tags.size.map(normalizeTag));
  const componentIds = new Set(components.map((c) => c.id));
  const byOwner = new Map<string, TextDto[]>();
  for (const text of texts) {
    if (!text.ownerId || !text.attribute) continue;
    byOwner.set(text.ownerId, [...(byOwner.get(text.ownerId) ?? []), text]);
  }

  const labels: LineLabel[] = [];
  byOwner.forEach((owned, ownerId) => {
    const name = owned.find((t) => nameTags.has(normalizeTag(t.attribute!)) && t.text.trim());
    if (!name) return;
    const size = owned.find((t) => sizeTags.has(normalizeTag(t.attribute!)) && t.text.trim()) ?? null;
    // En px la Y crece hacia abajo: el giro antihorario del DWG se invierte
    const direction = { x: Math.cos(name.rotation), y: -Math.sin(name.rotation) };
    const centers = [name, size].filter((t): t is TextDto => !!t).map((t) => textCenter(t, toPx, unitToPx));
    const { segment, diameter } = splitSegmentName(name.text);
    labels.push({
      ownerId,
      name: segment,
      size: size?.text.trim() || diameter,
      anchor: { x: centers.reduce((s, p) => s + p.x, 0) / centers.length, y: centers.reduce((s, p) => s + p.y, 0) / centers.length },
      direction,
      height: name.height * unitToPx,
      ownerIsComponent: componentIds.has(ownerId),
    });
  });

  // Rótulos escritos como texto suelto: un código de una sola palabra que termina en pulgadas ("LF-CY-26-4\"")
  for (const text of texts) {
    if (text.ownerId || text.attribute) continue;
    const { segment, diameter } = splitSegmentName(text.text);
    if (!diameter || /\s/.test(segment)) continue;
    labels.push({
      ownerId: text.id,
      name: segment,
      size: diameter,
      anchor: textCenter(text, toPx, unitToPx),
      direction: { x: Math.cos(text.rotation), y: -Math.sin(text.rotation) },
      height: text.height * unitToPx,
      ownerIsComponent: false,
    });
  }
  return labels;
}

/**
 * Diámetro en pulgadas al final del nombre de un segmento: "-4\"", "-12\"", "-1/2\"", "-1 1/2\"", "-2.5\"" (con comillas
 * rectas o tipográficas, o dos apóstrofos). Sin la marca de pulgadas no es un diámetro: "20-2.08-09" queda entero.
 */
const DIAMETER_SUFFIX = /\s*-\s*(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+|\/\d+)?)\s*(?:"|”|″|'')\s*$/;

/**
 * Separa el diámetro que algunos planos agregan al nombre del segmento (LF-LY-218-4" → LF-LY-218 y 4"): el nombre de la
 * línea es lo de antes; el diámetro se usa solo si el rótulo no trae el suyo.
 */
export function splitSegmentName(text: string): { segment: string; diameter: string | null } {
  const trimmed = text.trim();
  const match = DIAMETER_SUFFIX.exec(trimmed);
  const segment = match ? trimmed.slice(0, match.index).trim() : '';
  // Con otra comilla antes, la del final cierra una cita (LOCACION "LY-10"), no marca pulgadas
  if (!match || !segment || /["”″]/.test(segment)) return { segment: trimmed, diameter: null };
  return { segment, diameter: `${match[1].replace(/\s+/g, ' ')}"` };
}

/**
 * Texto del plano tal como se muestra en 3D: el nombre de una línea va sin su diámetro (LF-LY-218-4" → LF-LY-218). Es
 * nombre de línea si es un atributo de nombre (según `nameTags`) o, sin atributo, un código de una sola palabra que
 * termina en pulgadas (un rótulo escrito como texto suelto).
 */
export function planTextWithoutDiameter(text: Pick<TextDto, 'text' | 'attribute'>, nameTags: readonly string[]): string {
  const isName = text.attribute
    ? nameTags.some((tag) => normalizeTag(tag) === normalizeTag(text.attribute!))
    : !/\s/.test(splitSegmentName(text.text).segment);
  return isName ? splitSegmentName(text.text).segment : text.text;
}

/** Centro aproximado de un texto (px): su punto de inserción es el inicio de la línea base. */
function textCenter(text: TextDto, toPx: (p: Point2) => DiagramPoint, unitToPx: number): DiagramPoint {
  const start = toPx(text.position);
  const height = text.height * unitToPx;
  const along = { x: Math.cos(text.rotation), y: -Math.sin(text.rotation) };
  const up = { x: -Math.sin(text.rotation), y: -Math.cos(text.rotation) }; // perpendicular, hacia arriba del texto
  const halfLength = (text.text.trim().length * height * CHAR_WIDTH_RATIO) / 2;
  return { x: start.x + along.x * halfLength + up.x * (height / 2), y: start.y + along.y * halfLength + up.y * (height / 2) };
}

/**
 * Nombre y diámetro de cada tubería 3D:
 * 1. Un equipo que rotula su línea (p. ej. un pozo) se la da a la tubería que sale de él; si tiene varias, a la que
 *    pasa junto al rótulo.
 * 2. Un rótulo suelto va al tramo recto paralelo más cercano que pasa junto a él.
 * 3. Las tuberías sin rótulo heredan el de su vecina a través de un equipo en línea con dos tuberías (p. ej. una
 *    válvula). No se hereda a través de nodos (ahí cambia la corriente) ni de uniones (un ramal es otra línea).
 */
export function assignLineLabels(labels: readonly LineLabel[], runs: readonly PipeRun[]): Map<string, RunLine> {
  const own = new Map<string, LineLabel[]>();
  const add = (runId: string, label: LineLabel) => {
    const list = own.get(runId) ?? [];
    if (!list.some((l) => l.name === label.name && l.size === label.size)) list.push(label);
    own.set(runId, list);
  };
  const runsAt = new Map<string, PipeRun[]>();
  for (const run of runs) {
    for (const end of [run.start, run.end]) {
      const id = equipmentOf(end);
      if (id) runsAt.set(id, [...(runsAt.get(id) ?? []), run]);
    }
  }

  for (const label of labels) {
    const connected = label.ownerIsComponent ? [...new Set(runsAt.get(label.ownerId) ?? [])] : [];
    if (connected.length === 1) {
      add(connected[0].id, label);
      continue;
    }
    const best = nearestParallel(label, connected.length > 1 ? connected : runs);
    if (best) add(best.id, label);
  }

  const result = new Map<string, RunLine>();
  own.forEach((list, runId) => result.set(runId, { ...summary(list), labels: list, inheritedVia: null }));

  // Herencia a través de equipos en línea (dos tuberías): se repite para cadenas de válvulas
  const runById = new Map(runs.map((r) => [r.id, r]));
  let changed = true;
  while (changed) {
    changed = false;
    runsAt.forEach((atEquipment, equipmentId) => {
      const unique = [...new Set(atEquipment)];
      if (unique.length !== 2) return;
      const [a, b] = unique;
      const [from, to] = result.has(a.id) && !result.has(b.id) ? [a, b] : result.has(b.id) && !result.has(a.id) ? [b, a] : [null, null];
      if (!from || !to || !runById.has(to.id)) return;
      const source = result.get(from.id)!;
      result.set(to.id, { ...source, inheritedVia: equipmentId });
      changed = true;
    });
  }
  return result;
}

function summary(labels: LineLabel[]): { name: string; size: string | null } {
  const names = [...new Set(labels.map((l) => l.name))];
  const sizes = [...new Set(labels.map((l) => l.size).filter((s): s is string => !!s))];
  return { name: names.join(' / '), size: sizes.length ? sizes.join(' / ') : null };
}

function equipmentOf(end: PipeRunEnd): string | null {
  return end.kind === 'equipment' ? end.connection.equipmentId : null;
}

/** Tubería con el tramo recto paralelo al rótulo más cercano a él (dentro de MAX_DISTANCE_FACTOR alturas de texto). */
function nearestParallel(label: LineLabel, runs: readonly PipeRun[]): PipeRun | null {
  let best: { run: PipeRun; distance: number } | null = null;
  for (const run of runs) {
    for (const segment of run.segments) {
      if (segment.type !== 'line') continue;
      const distance = parallelDistance(label, segment.from, segment.to);
      if (distance !== null && (!best || distance < best.distance)) best = { run, distance };
    }
  }
  return best?.run ?? null;
}

/**
 * Distancia (px) del rótulo al tramo a→b si corre junto a él: paralelo, a menos de MAX_DISTANCE_FACTOR alturas de texto
 * y frente al tramo (puede asomar un poco más allá, p. ej. junto al pozo donde empieza). null si no.
 */
function parallelDistance(label: LineLabel, a: DiagramPoint, b: DiagramPoint): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return null;
  if (Math.abs((dx * label.direction.x + dy * label.direction.y) / length) < PARALLEL_COS) return null;
  const along = ((label.anchor.x - a.x) * dx + (label.anchor.y - a.y) * dy) / length;
  if (along < -label.height * 2 || along > length + label.height * 2) return null;
  const distance = Math.abs((label.anchor.x - a.x) * dy - (label.anchor.y - a.y) * dx) / length;
  return distance <= label.height * MAX_DISTANCE_FACTOR ? distance : null;
}

/** Línea suelta del dibujo en px, para saber si tiene rótulo propio. */
export interface PlanLine {
  id: string;
  layer: string;
  points: DiagramPoint[];
}

/** Trazo recto del dibujo de un componente (p. ej. la salida de un pozo), en px. */
export type PlanStroke = readonly [DiagramPoint, DiagramPoint];

/** Fracción de `joinPx` a la que un extremo todavía está sobre el eje de un trazo (para continuarlo). */
const ON_AXIS_FACTOR = 0.25;

/**
 * Líneas con rótulo propio: cada rótulo es de la línea paralela más cercana que corre junto a él (entre todas las
 * candidatas, así una línea no se apropia del rótulo de su vecina). Las líneas de `chained` (p. ej. las punteadas) unidas
 * extremo con extremo, en la misma capa, a una línea con rótulo también lo tienen: una línea partida en varios trazos
 * lleva el rótulo una sola vez.
 *
 * El rótulo de un componente (el SEGMENT de un pozo) nombra la línea que sale de él: si el trazo paralelo más cercano es
 * del dibujo del propio componente (`ownStrokes`: su salida), el rótulo es de ese trazo y no de una línea que corre a su
 * lado (p. ej. la línea inactiva punteada junto a LY-242). Solo lo recibe una línea de `chained` que continúa ese trazo
 * desde su punta.
 */
export function labeledLines(
  labels: readonly LineLabel[],
  lines: readonly PlanLine[],
  chained: ReadonlySet<string>,
  joinPx: number,
  ownStrokes: ReadonlyMap<string, readonly PlanStroke[]> = new Map(),
): Set<string> {
  const labeled = new Set<string>();
  for (const label of labels) {
    let best: { id: string; distance: number } | null = null;
    for (const line of lines) {
      for (let i = 1; i < line.points.length; i++) {
        const distance = parallelDistance(label, line.points[i - 1], line.points[i]);
        if (distance !== null && (!best || distance < best.distance)) best = { id: line.id, distance };
      }
    }
    const own = nearestOwnStroke(label, ownStrokes.get(label.ownerId) ?? []);
    if (own && (!best || own.distance <= best.distance)) {
      for (const line of lines) if (chained.has(line.id) && continuesStroke(line, own.stroke, joinPx)) labeled.add(line.id);
      continue;
    }
    if (best) labeled.add(best.id);
  }

  const ends = (line: PlanLine) => [line.points[0], line.points[line.points.length - 1]];
  const touch = (a: PlanLine, b: PlanLine) => ends(a).some((p) => ends(b).some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= joinPx));
  const pending = lines.filter((l) => chained.has(l.id) && !labeled.has(l.id) && l.points.length >= 2);
  const queue = lines.filter((l) => labeled.has(l.id) && chained.has(l.id));
  while (queue.length > 0) {
    const current = queue.pop()!;
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].layer !== current.layer || !touch(current, pending[i])) continue;
      labeled.add(pending[i].id);
      queue.push(...pending.splice(i, 1));
    }
  }
  return labeled;
}

/**
 * Trazo del propio componente junto al que corre su rótulo (el más cercano). Los trazos más cortos que el alto del texto
 * no cuentan: son las cuerdas de un círculo dibujado por tramos, no una salida.
 */
function nearestOwnStroke(label: LineLabel, strokes: readonly PlanStroke[]): { stroke: PlanStroke; distance: number } | null {
  let best: { stroke: PlanStroke; distance: number } | null = null;
  for (const stroke of strokes) {
    if (Math.hypot(stroke[1].x - stroke[0].x, stroke[1].y - stroke[0].y) < label.height) continue;
    const distance = parallelDistance(label, stroke[0], stroke[1]);
    if (distance !== null && (!best || distance < best.distance)) best = { stroke, distance };
  }
  return best;
}

/**
 * La línea continúa el trazo: uno de sus extremos está en la punta del trazo, sobre su eje (una línea que pasa al lado,
 * aunque sea cerca de la punta, no lo continúa), y desde ahí no vuelve sobre el trazo.
 */
function continuesStroke(line: PlanLine, stroke: PlanStroke, joinPx: number): boolean {
  if (line.points.length < 2) return false;
  const lineEnds: [DiagramPoint, DiagramPoint][] = [
    [line.points[0], line.points[1]],
    [line.points[line.points.length - 1], line.points[line.points.length - 2]],
  ];
  const onAxis = joinPx * ON_AXIS_FACTOR;
  for (const [tip, other] of [stroke, [stroke[1], stroke[0]]] as const) {
    const length = Math.hypot(tip.x - other.x, tip.y - other.y);
    if (length < 1e-6) continue;
    const u = { x: (tip.x - other.x) / length, y: (tip.y - other.y) / length }; // hacia afuera del trazo
    for (const [end, next] of lineEnds) {
      const along = (end.x - tip.x) * u.x + (end.y - tip.y) * u.y;
      const lateral = Math.abs((end.x - tip.x) * u.y - (end.y - tip.y) * u.x);
      if (lateral > onAxis || along < -onAxis || along > joinPx) continue;
      const leaving = { x: next.x - end.x, y: next.y - end.y };
      const leavingLength = Math.hypot(leaving.x, leaving.y);
      if (leavingLength > 1e-6 && (leaving.x * u.x + leaving.y * u.y) / leavingLength >= -0.5) return true;
    }
  }
  return false;
}
