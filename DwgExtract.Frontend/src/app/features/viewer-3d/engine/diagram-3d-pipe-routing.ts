import { PipeRun, PipeRunEnd } from '../../../shared/diagram-3d/diagram-pipe-network';
import { ArrowEnd, EquipmentConnection } from '../../../shared/diagram-3d/diagram-topology.models';
import type { Size3 } from './diagram-3d-layout';
import type { PipeEndKind } from './diagram-3d-pipes';
import { add, distance3, dot, normalize, PipeSegment3, pointOn, polyline, reversePath, scale, segmentUntil, sub, toPath3 } from './diagram-3d-pipe-path';

/** Rectángulo en planta (m). */
export interface PlanBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Boquilla de destino ya colocada: cara de conexión, dirección hacia afuera y largo del tramo recto de salida. */
export interface PortAnchor {
  kind: 'port';
  position: Size3;
  direction: Size3;
  stub: number;
}

/**
 * Sin boquilla: el tubo termina en la superficie del modelo, buscada con un rayo horizontal hacia el centro del equipo
 * (`hit`); si no toca nada, en la cara de `modelBox`.
 */
export interface SurfaceAnchor {
  kind: 'surface';
  center: Size3;
  modelBox: PlanBox;
  hit: (from: Size3, direction: Size3) => Size3 | null;
}

export type EndAnchor = PortAnchor | SurfaceAnchor;

/**
 * Equipo que no está en el suelo ("Sobre otro equipo" o "Sobre plataforma"): la tubería llega a la altura normal hasta un
 * costado de lo que lo sostiene, sube por fuera y entra al equipo a su altura.
 */
export interface RaisedEquipment {
  /** Altura (m) de la parte inferior del equipo. */
  bottom: number;
  /** Altura (m) de la parte superior del equipo. */
  top: number;
  /** Planta que ocupan el equipo y lo que lo sostiene (sus bases o su estructura): la subida va por fuera. */
  clearArea: PlanBox;
  /** Área de su ícono en el 2D cuando en 3D quedó en otro lugar (sobre otro equipo): ahí terminan sus flechas. */
  originalArea: PlanBox | null;
}

/** Lo que hace falta saber de cada equipo para llevar las tuberías hasta él. */
export interface RoutingContext {
  pxToMeters: number;
  pipeHeight: number;
  /** Área del equipo con su losa: la tubería se corta donde entra a ella. */
  areaOf(equipmentId: string): PlanBox | null;
  anchorFor(connection: EquipmentConnection, diameter: number): EndAnchor | null;
  diameterOf(strokeWidth: number): number;
  /** Datos del equipo si no está en el suelo; null (o sin la función) si está en el suelo. */
  raisedOf?(equipmentId: string): RaisedEquipment | null;
}

export interface RoutedPipe {
  id: string;
  path: PipeSegment3[];
  color: string;
  strokeWidth: number;
  activeId: string | null;
  /** Accesorio de cada extremo: brida (boquilla), collarín (superficie), brida ciega (libre); null = tapa simple. */
  ends: { start: PipeEndKind | null; end: PipeEndKind | null };
}

/** Los tubos penetran un poco en la superficie del modelo para que se vean unidos a él. */
const SURFACE_PENETRATION = 0.02;
const VERTICAL_PORT = 0.5;
const SAME_HEIGHT = 1e-3;
/** Largo mínimo del tramo recto que sale de una boquilla (m); si no, dos diámetros. */
export const MIN_STUB = 0.15;

/** Cada tubería continua en metros, con sus extremos llevados hasta la boquilla o la superficie del equipo al que llegan. */
export function routePipeRuns(runs: PipeRun[], context: RoutingContext): RoutedPipe[] {
  return runs.map((run) => {
    let path = toPath3(run.segments, context.pxToMeters, context.pipeHeight);
    const ends: RoutedPipe['ends'] = { start: endKind(run.start), end: endKind(run.end) };
    const diameter = context.diameterOf(run.strokeWidth);
    (['start', 'end'] as const).forEach((end) => {
      const runEnd: PipeRunEnd = run[end];
      if (runEnd.kind !== 'equipment') return;
      const area = context.areaOf(runEnd.connection.equipmentId);
      const anchor = context.anchorFor(runEnd.connection, diameter);
      const raised = context.raisedOf?.(runEnd.connection.equipmentId) ?? null;
      if (!area || !anchor) return;
      ends[end] = anchor.kind;
      path = raised ? routeToRaisedEquipment(path, end, anchor, raised, context.pipeHeight, diameter) : routeToEquipment(path, end, anchor, area, context.pipeHeight);
    });
    return { id: run.id, path, color: run.color, strokeWidth: run.strokeWidth, activeId: run.activeId, ends };
  });
}

/**
 * Extremo en una unión o libre; los que llegan a un equipo se definen al llevarlos hasta él (sin equipo ubicado: null).
 * En un nodo del P&ID el modelo del nodo tapa el extremo, como en una unión.
 */
function endKind(end: PipeRunEnd): PipeEndKind | null {
  if (end.kind === 'equipment') return null;
  return end.kind === 'node' ? 'junction' : end.kind;
}

/**
 * Lleva un extremo de la tubería hasta el equipo: corta lo que entra a su área y agrega el tramo final hasta la boquilla
 * (recto, en L o en U, bajando o subiendo si está a otra altura) o hasta la superficie del modelo.
 */
export function routeToEquipment(path: PipeSegment3[], end: ArrowEnd, anchor: EndAnchor, area: PlanBox, pipeHeight: number): PipeSegment3[] {
  if (path.length === 0) return path;
  const forward = end === 'end' ? path : reversePath(path);
  const { kept, last } = trimAtArea(forward, area);
  const tail = anchor.kind === 'port' ? portTail(last, anchor, pipeHeight) : surfaceTail(last, anchor);
  const routed = [...kept, ...polyline([last, ...tail])];
  return end === 'end' ? routed : reversePath(routed);
}

/** Separación entre la subida y lo que sostiene al equipo, además del radio del tubo (m). */
const RISER_CLEARANCE = 0.15;
/** La tubería entra a un equipo sin boquillas un poco por encima de su parte inferior: esta fracción de su alto, acotada. */
const RAISED_ENTRY_RATIO = 0.25;
const MAX_RAISED_ENTRY = 0.6;
/** Las subidas a un equipo sin boquillas van frente a la mitad central de su costado, para entrar de frente a él. */
const ENTRY_SPAN = 0.5;

/** Lado de una caja en planta: eje y sentido hacia afuera. */
interface BoxSide {
  axis: 'x' | 'z';
  sign: 1 | -1;
}

/**
 * Lleva un extremo de la tubería hasta un equipo que no está en el suelo. La flecha termina donde estaba su ícono en el
 * 2D (o en el borde de lo que lo sostiene): desde ahí la tubería va a la altura normal hasta un costado, bordeando lo
 * que haya debajo, sube en vertical por fuera y entra al equipo: de frente a su boquilla o, sin boquillas, un poco por
 * encima de su parte inferior.
 */
export function routeToRaisedEquipment(
  path: PipeSegment3[],
  end: ArrowEnd,
  anchor: EndAnchor,
  raised: RaisedEquipment,
  pipeHeight: number,
  diameter: number,
): PipeSegment3[] {
  if (path.length === 0) return path;
  const forward = end === 'end' ? path : reversePath(path);
  const box = expandBox(raised.clearArea, diameter / 2 + RISER_CLEARANCE);
  const { kept, last } = trimAtArea(forward, raised.originalArea ?? box);
  const center = { x: (box.minX + box.maxX) / 2, y: pipeHeight, z: (box.minZ + box.maxZ) / 2 };

  const horizontalPort = anchor.kind === 'port' && Math.abs(normalize(anchor.direction).y) < VERTICAL_PORT ? anchor : null;
  // Con boquilla horizontal, la subida va frente a ella; si no, por el costado que mira hacia donde llega la flecha
  const side = horizontalPort ? sideFacing(horizontalPort.direction) : sideFacing(sub(last, center));
  const along: 'x' | 'z' = side.axis === 'x' ? 'z' : 'x';
  let alongValue: number;
  if (horizontalPort) {
    alongValue = add(horizontalPort.position, scale(normalize(horizontalPort.direction), horizontalPort.stub))[along];
  } else {
    const span = along === 'x' ? [box.minX, box.maxX] : [box.minZ, box.maxZ];
    const half = ((span[1] - span[0]) / 2) * ENTRY_SPAN;
    const mid = (span[0] + span[1]) / 2;
    alongValue = Math.min(mid + half, Math.max(mid - half, last[along]));
  }
  const foot = { ...center, [side.axis]: side.axis === 'x' ? (side.sign > 0 ? box.maxX : box.minX) : side.sign > 0 ? box.maxZ : box.minZ, [along]: alongValue };

  let tail: Size3[];
  if (anchor.kind === 'port') {
    const port = anchor;
    // portTail sube junto a `foot` hasta la altura de la boquilla y entra recto (también si la boquilla es vertical)
    const top = horizontalPort ? { ...foot, y: add(port.position, scale(normalize(port.direction), port.stub)).y } : foot;
    tail = [top, ...portTail(top, port, top.y)];
  } else {
    const entryHeight = raised.bottom + Math.min(MAX_RAISED_ENTRY, Math.max(diameter, (raised.top - raised.bottom) * RAISED_ENTRY_RATIO));
    const top = { ...foot, y: Math.min(entryHeight, raised.top - diameter / 2) };
    tail = [top, ...surfaceTail(top, anchor)];
  }
  const routed = [...kept, ...polyline([last, ...pathAroundBox(last, foot, side, box), ...tail])];
  return end === 'end' ? routed : reversePath(routed);
}

/** Lado de la caja hacia el que apunta la dirección (el eje dominante en planta). */
function sideFacing(direction: Size3): BoxSide {
  return Math.abs(direction.x) >= Math.abs(direction.z)
    ? { axis: 'x', sign: direction.x >= 0 ? 1 : -1 }
    : { axis: 'z', sign: direction.z >= 0 ? 1 : -1 };
}

export function unionBox(a: PlanBox, b: PlanBox): PlanBox {
  return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ) };
}

function expandBox(box: PlanBox, margin: number): PlanBox {
  return { minX: box.minX - margin, maxX: box.maxX + margin, minZ: box.minZ - margin, maxZ: box.maxZ + margin };
}

/**
 * Recorrido en planta desde `from` hasta `to` (un punto en el lado `side` de la caja) sin atravesarla: en L si `from`
 * está de ese lado; si no, bordeando la caja por el costado más cercano a `from`. Desde dentro de la caja va directo.
 */
export function pathAroundBox(from: Size3, to: Size3, side: BoxSide, box: PlanBox): Size3[] {
  const other: 'x' | 'z' = side.axis === 'x' ? 'z' : 'x';
  const min = (axis: 'x' | 'z') => (axis === 'x' ? box.minX : box.minZ);
  const max = (axis: 'x' | 'z') => (axis === 'x' ? box.maxX : box.maxZ);
  const inside = (axis: 'x' | 'z') => from[axis] > min(axis) && from[axis] < max(axis);
  if (inside('x') && inside('z')) return [to];

  const at = (axisValue: number, otherValue: number): Size3 => ({ ...to, [side.axis]: axisValue, [other]: otherValue });
  // Del lado de la subida: primero a lo largo del costado y luego hacia él
  if ((from[side.axis] - to[side.axis]) * side.sign >= 0) return [at(from[side.axis], to[other]), to];
  // Del otro lado o de costado: se va al borde más cercano en el otro eje y se sigue por él hasta el lado de la subida
  const edge = from[other] < (min(other) + max(other)) / 2 ? min(other) : max(other);
  return [at(from[side.axis], edge), at(to[side.axis], edge), to];
}

/** Corta la tubería donde entra al área del equipo (si su final está dentro); devuelve lo que queda y su último punto. */
export function trimAtArea(path: PipeSegment3[], area: PlanBox): { kept: PipeSegment3[]; last: Size3 } {
  const inside = (p: Size3) => p.x >= area.minX && p.x <= area.maxX && p.z >= area.minZ && p.z <= area.maxZ;
  const end = path[path.length - 1].to;
  if (!inside(end)) return { kept: path, last: end };

  const kept = [...path];
  while (kept.length) {
    const segment = kept.pop()!;
    if (inside(segment.from)) continue;
    // Este tramo entra al área: se busca el punto de entrada (bisección, sirve para rectas y curvas)
    let outside = 0;
    let within = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (outside + within) / 2;
      if (inside(pointOn(segment, mid))) within = mid;
      else outside = mid;
    }
    const cut = segmentUntil(segment, outside);
    return { kept: [...kept, cut], last: cut.to };
  }
  // Toda la tubería está dentro del área (muy corta): se parte desde su inicio
  return { kept: [], last: path[0].from };
}

/**
 * Tramo final hasta una boquilla. Horizontal: a la altura de la tubería hasta quedar frente al tramo de salida (recto
 * o en L; en U si se llega por detrás), luego sube o baja si la boquilla está a otra altura y entra recto.
 * Vertical: sube (o baja) junto al área del equipo hasta la altura del tramo de salida, pasa por encima y entra.
 */
export function portTail(from: Size3, anchor: PortAnchor, pipeHeight: number): Size3[] {
  const direction = normalize(anchor.direction);
  const stubEnd = add(anchor.position, scale(direction, anchor.stub));

  if (Math.abs(direction.y) >= VERTICAL_PORT) {
    const raised = { x: from.x, y: stubEnd.y, z: from.z };
    return [raised, stubEnd, anchor.position];
  }

  const axis = normalize({ x: direction.x, y: 0, z: direction.z });
  const stubAtPipeHeight = { x: stubEnd.x, y: pipeHeight, z: stubEnd.z };
  const ahead = dot(sub(from, stubAtPipeHeight), axis);
  const lineUp = Math.abs(stubEnd.y - pipeHeight) > SAME_HEIGHT ? [stubAtPipeHeight, stubEnd] : [stubAtPipeHeight];

  if (ahead >= 0) {
    // Frente a la boquilla: un tramo perpendicular a su eje para alinearse (en L) y luego recto hacia ella
    const corner = add(stubAtPipeHeight, scale(axis, ahead));
    return [corner, ...lineUp, anchor.position];
  }
  // Por detrás: se sale hacia el frente de la boquilla y se vuelve (en U)
  const clearance = anchor.stub;
  const out = add(from, scale(axis, -ahead + clearance));
  const front = add(stubAtPipeHeight, scale(axis, clearance));
  return [out, front, ...lineUp, anchor.position];
}

/** Tramo final hasta la superficie del modelo: rayo horizontal hacia su centro; si no lo toca, la cara de su caja. */
export function surfaceTail(from: Size3, anchor: SurfaceAnchor): Size3[] {
  const direction = normalize({ x: anchor.center.x - from.x, y: 0, z: anchor.center.z - from.z });
  if (direction.x === 0 && direction.z === 0) return [];
  const hit = anchor.hit(from, direction) ?? boxEntry(from, direction, anchor.modelBox);
  if (!hit) return [{ x: anchor.center.x, y: from.y, z: anchor.center.z }];
  return [add({ x: hit.x, y: from.y, z: hit.z }, scale(direction, SURFACE_PENETRATION))];
}

/** Punto donde un rayo horizontal entra a la caja en planta; null si no la toca (o si ya está dentro, el propio origen). */
export function boxEntry(origin: Size3, direction: Size3, box: PlanBox): Size3 | null {
  let tMin = 0;
  let tMax = Infinity;
  for (const [o, d, min, max] of [
    [origin.x, direction.x, box.minX, box.maxX],
    [origin.z, direction.z, box.minZ, box.maxZ],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (o < min || o > max) return null;
      continue;
    }
    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return add(origin, scale(direction, tMin));
}

/** Distancia del final de la tubería a un punto (para verificar que llegó a su boquilla). */
export function endDistance(path: PipeSegment3[], end: ArrowEnd, point: Size3): number {
  const at = end === 'end' ? path[path.length - 1].to : path[0].from;
  return distance3(at, point);
}
