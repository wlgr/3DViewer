import { DiagramArrow2D, DiagramImage2D, DiagramPoint, DiagramRect, DiagramScene2D, DiagramSegment2D } from './diagram-svg.models';
import {
  ArrowEnd,
  ConnectionConfidence,
  ConnectionSide,
  DiagramTopology,
  EquipmentConnection,
  FreeEnd,
} from './diagram-topology.models';

/**
 * Distancias en píxeles del diagrama (no dependen de k ni de la escala). En los diagramas medidos, los extremos unidos
 * a un equipo quedan a 2 px o menos de su ícono y el resto a 4 px o más; algunas puntas quedan a unos 15 px de un pozo
 * pero apuntan hacia él.
 */
export const ATTACHED_DISTANCE_PX = 3;
export const INFERRED_DISTANCE_PX = 20;
/** Alcance del rayo que comprueba que la flecha apunta al ícono: más largo que la distancia, porque las flechas en diagonal llegan en ángulo. */
const INFERRED_RAY_PX = 30;

interface Endpoint {
  arrow: DiagramArrow2D;
  end: ArrowEnd;
  point: DiagramPoint;
  /** Dirección unitaria hacia donde está el equipo (la contraria a la tubería). */
  inward: DiagramPoint;
}

interface Match {
  image: DiagramImage2D;
  distance: number;
  confidence: ConnectionConfidence;
}

/**
 * Deduce a qué equipo llega cada extremo de cada flecha, por qué lado y si es entrada o salida; separa las flechas que
 * solo anotan (unen textos o cuadros de datos) de las tuberías. El SVG guardado no indica estas uniones: se deducen
 * por cercanía al ícono y por la dirección de la flecha.
 */
export function computeDiagramTopology(diagram: DiagramScene2D): DiagramTopology {
  const equipment = diagram.images.filter((image) => image.kind === 'equipment');
  const dataBoxes = diagram.images.filter((image) => image.kind === 'measurement' || image.kind === 'calculation');
  const texts = diagram.images.filter((image) => image.kind === 'text');

  const connections: EquipmentConnection[] = [];
  const freeEnds: FreeEnd[] = [];
  const pipeArrowIds = new Set<string>();
  const annotationArrowIds = new Set<string>();

  diagram.arrows.forEach((arrow) => {
    const endpoints = arrowEndpoints(arrow);
    const matches = endpoints.map((endpoint) => bestMatch(endpoint, equipment));
    // En los extremos que no llegan a un equipo: ¿tocan un cuadro de datos o un texto?
    const atDataBox = endpoints.map((endpoint, i) => !matches[i] && !!bestMatch(endpoint, dataBoxes));
    const atText = endpoints.map((endpoint, i) => !matches[i] && !!bestMatch(endpoint, texts));

    // Anotación: señala un cuadro de medición o de cálculo, o une solo textos/cuadros. Una flecha que sale de un texto
    // hacia un equipo (p. ej. "MACROFOSA") sí es tubería: el texto nombra de dónde viene el fluido.
    const isAnnotation = atDataBox.some(Boolean) || endpoints.every((_, i) => atDataBox[i] || atText[i]);
    if (isAnnotation) {
      annotationArrowIds.add(arrow.id);
      return;
    }
    pipeArrowIds.add(arrow.id);

    endpoints.forEach((endpoint, index) => {
      const match = matches[index];
      if (!match) {
        freeEnds.push({ arrowId: arrow.id, end: endpoint.end, point: endpoint.point });
        return;
      }
      const outward = { x: -endpoint.inward.x, y: -endpoint.inward.y };
      const side = sideFromDirection(outward);
      connections.push({
        equipmentId: match.image.id,
        arrowId: arrow.id,
        end: endpoint.end,
        role: !arrow.hasHead ? 'unknown' : endpoint.end === 'start' ? 'outlet' : 'inlet',
        side,
        offset: offsetAlongSide(endpoint.point, match.image.rect, side),
        point: endpoint.point,
        outward,
        confidence: match.confidence,
      });
    });
  });

  const byEquipment = new Map<string, EquipmentConnection[]>();
  connections.forEach((connection) => {
    const list = byEquipment.get(connection.equipmentId) ?? [];
    list.push(connection);
    byEquipment.set(connection.equipmentId, list);
  });

  return { connections, byEquipment, freeEnds, pipeArrowIds, annotationArrowIds };
}

/** Inicio y punta de la flecha, con la dirección hacia el equipo: detrás del inicio y delante de la punta. */
function arrowEndpoints(arrow: DiagramArrow2D): Endpoint[] {
  return (['start', 'end'] as const).map((end) => ({
    arrow,
    end,
    point: end === 'start' ? arrow.start : arrow.end,
    inward: endpointInward(arrow, end),
  }));
}

/** Dirección unitaria "hacia afuera" de la flecha en un extremo: detrás de su inicio o delante de su punta. */
export function endpointInward(arrow: DiagramArrow2D, end: ArrowEnd): DiagramPoint {
  if (end === 'end') return segmentDirection(arrow.segments[arrow.segments.length - 1], 'end');
  const direction = segmentDirection(arrow.segments[0], 'start');
  return { x: -direction.x, y: -direction.y };
}

/** Dirección de avance de la flecha en su inicio o en su final (en una curva, la de su tangente en ese extremo). */
function segmentDirection(segment: DiagramSegment2D | undefined, at: ArrowEnd): DiagramPoint {
  if (!segment) return { x: 0, y: 0 };
  const [from, to] =
    segment.type === 'quad'
      ? at === 'start'
        ? [segment.from, isSamePoint(segment.control, segment.from) ? segment.to : segment.control]
        : [isSamePoint(segment.control, segment.to) ? segment.from : segment.control, segment.to]
      : [segment.from, segment.to];
  return normalize({ x: to.x - from.x, y: to.y - from.y });
}

/**
 * Ícono al que llega el extremo: pegado (dentro o a ATTACHED_DISTANCE_PX) o deducido (a INFERRED_DISTANCE_PX y
 * apuntando hacia él). Gana el pegado; entre iguales el más cercano, y si está dentro de varios, el de centro más cercano.
 */
function bestMatch(endpoint: Endpoint, images: DiagramImage2D[]): Match | null {
  let best: (Match & { centerDistance: number }) | null = null;
  for (const image of images) {
    const distance = distanceToRect(endpoint.point, image.rect);
    let confidence: ConnectionConfidence | null = null;
    if (distance <= ATTACHED_DISTANCE_PX) confidence = 'attached';
    else if (distance <= INFERRED_DISTANCE_PX && rayHitsRect(endpoint.point, endpoint.inward, image.rect, INFERRED_RAY_PX)) confidence = 'inferred';
    if (!confidence) continue;

    const centerDistance = Math.hypot(endpoint.point.x - image.center.x, endpoint.point.y - image.center.y);
    const candidate = { image, distance, confidence, centerDistance };
    if (!best || isBetter(candidate, best)) best = candidate;
  }
  return best;
}

function isBetter(a: Match & { centerDistance: number }, b: Match & { centerDistance: number }): boolean {
  if (a.confidence !== b.confidence) return a.confidence === 'attached';
  if (a.distance !== b.distance) return a.distance < b.distance;
  return a.centerDistance < b.centerDistance;
}

/** Lado por donde sale la tubería: el del eje que domina su dirección (en el SVG, y crece hacia abajo). */
export function sideFromDirection(outward: DiagramPoint): ConnectionSide {
  if (Math.abs(outward.x) >= Math.abs(outward.y)) return outward.x < 0 ? 'left' : 'right';
  return outward.y < 0 ? 'top' : 'bottom';
}

function offsetAlongSide(point: DiagramPoint, rect: DiagramRect, side: ConnectionSide): number {
  const ratio = side === 'left' || side === 'right' ? (point.y - rect.y) / rect.height : (point.x - rect.x) / rect.width;
  return Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0.5));
}

export function distanceToRect(point: DiagramPoint, rect: DiagramRect): number {
  const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.width));
  const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.height));
  return Math.hypot(dx, dy);
}

/** El rayo desde `origin` en `direction` (unitaria) entra al rectángulo antes de recorrer `maxDistance`. */
export function rayHitsRect(origin: DiagramPoint, direction: DiagramPoint, rect: DiagramRect, maxDistance: number): boolean {
  let tMin = 0;
  let tMax = maxDistance;
  const axes: [number, number, number, number][] = [
    [origin.x, direction.x, rect.x, rect.x + rect.width],
    [origin.y, direction.y, rect.y, rect.y + rect.height],
  ];
  for (const [o, d, min, max] of axes) {
    if (Math.abs(d) < 1e-9) {
      if (o < min || o > max) return false;
      continue;
    }
    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }
  return true;
}

function normalize(v: DiagramPoint): DiagramPoint {
  const length = Math.hypot(v.x, v.y);
  return length > 0 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 };
}

function isSamePoint(a: DiagramPoint, b: DiagramPoint): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
}
