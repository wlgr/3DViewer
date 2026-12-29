import { PipeNetwork, PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import type { PipeGroups } from './pipe-groups';

/** Por qué se sabe el sentido de una tubería: un dato del plano (seguro) o una deducción por la red. */
export type FlowReason =
  | { kind: 'arrow' }
  | { kind: 'check'; equipmentId: string }
  | { kind: 'plant' }
  | { kind: 'network'; sources: string[] }
  /** Hacia la salida más cercana de la red: `outlet` es ese punto (p. ej. "node:<id>", "equipment:<id>"). */
  | { kind: 'outlet'; outlet: string }
  | { kind: 'balance'; junctionId: string };

/** Sentido de una tubería teórica: `forward` = va de su primer extremo (`endsOf[0]`) al segundo. */
export interface GroupFlow {
  forward: boolean;
  reason: FlowReason;
}

export const isSureFlow = (reason: FlowReason) => reason.kind === 'arrow' || reason.kind === 'check' || reason.kind === 'plant';

/** Punta de flecha suelta del plano, en px (Y hacia abajo). */
export interface FlowArrowPx {
  tip: DiagramPoint;
  direction: DiagramPoint;
  length: number;
  /** La flecha es la de un símbolo que la tubería atraviesa (p. ej. una válvula check sin figura 3D). */
  equipmentId?: string;
}

export interface FlowInput {
  network: Pick<PipeNetwork, 'runs'>;
  groups: PipeGroups;
  arrows: readonly FlowArrowPx[];
  /** Sentido que marca cada equipo (p. ej. una válvula check), en px. */
  equipmentFlow: ReadonlyMap<string, DiagramPoint>;
  /** Tuberías con sentido oficial (Plant 3D): su inicio→fin es el sentido del flujo. */
  directedRunIds: ReadonlySet<string>;
  /**
   * Papel del equipo en la red: origen del fluido (un pozo productor); neutro (no es ni origen ni destino: un pozo
   * abandonado o inyector, o una válvula, que con una sola tubería es un extremo ciego); cerrado (una válvula cerrada:
   * corta el paso); o null (cualquier otro: si es un extremo de la red, es un destino).
   */
  roleOf: (equipmentId: string) => 'source' | 'neutral' | 'closed' | null;
  /** Distancia máxima (px) de una flecha suelta a su tubería, además de su propio largo. */
  arrowTolerancePx?: number;
}

/** Una flecha suelta es de una tubería si corre paralela a uno de sus tramos (a menos de ~25°). */
const ARROW_PARALLEL_COS = 0.9;
/** La flecha de una válvula check debe apuntar más o menos a lo largo de la tubería (a menos de 60°). */
const CHECK_ALIGNED_COS = 0.5;

/**
 * Sentido del flujo de cada tubería teórica:
 * 1. Seguro: flechas sueltas sobre la tubería, válvulas check en ella y datos de Plant 3D. Si se contradicen, la
 *    tubería queda sin sentido.
 * 2. Deducido por la red (grafo: tuberías teóricas = tramos; tes, nodos y equipos = puntos). Orígenes = pozos; destinos
 *    = los extremos de la red que no son pozos ni válvulas (una válvula en un extremo es ciega); una válvula cerrada corta
 *    el paso. Si de un lado de la tubería solo hay orígenes y del otro hay destinos, va hacia los destinos.
 * 3. Hacia la salida más cercana (por el largo de las tuberías), también en anillos.
 * 4. Balance: en una te o un nodo, si todas las tuberías menos una entran, la que falta sale (y al revés).
 * Lo seguro manda; una tubería con datos contradictorios no se deduce.
 */
export function inferFlow(input: FlowInput): Map<string, GroupFlow> {
  const { groups, network } = input;
  const result = new Map<string, GroupFlow>();
  const conflicts = new Set<string>();

  // 1. Seguro: cada pista dice si su tubería va en el sentido de su tubería teórica
  const sure = new Map<string, { forward: boolean; reason: FlowReason }[]>();
  const addSure = (run: PipeRun, runForward: boolean, reason: FlowReason) => {
    const groupId = groups.groupOf.get(run.id);
    const along = groups.forwardOf.get(run.id);
    if (!groupId || along === undefined) return;
    sure.set(groupId, [...(sure.get(groupId) ?? []), { forward: runForward === along, reason }]);
  };
  for (const arrow of input.arrows) {
    const hit = nearestParallel(arrow, network.runs, input.arrowTolerancePx ?? 4);
    if (hit) addSure(hit.run, hit.along, arrow.equipmentId ? { kind: 'check', equipmentId: arrow.equipmentId } : { kind: 'arrow' });
  }
  for (const run of network.runs) {
    if (input.directedRunIds.has(run.id)) addSure(run, true, { kind: 'plant' });
    (['start', 'end'] as const).forEach((which) => {
      const end = run[which];
      if (end.kind !== 'equipment') return;
      const marked = input.equipmentFlow.get(end.connection.equipmentId);
      const inward = inwardDirection(run, which);
      if (!marked || !inward) return;
      const cos = dot(marked, inward);
      if (Math.abs(cos) < CHECK_ALIGNED_COS) return;
      // Entra a la válvula por este extremo si su flecha sigue el avance del tubo hacia ella
      const intoValve = cos > 0;
      addSure(run, which === 'end' ? intoValve : !intoValve, { kind: 'check', equipmentId: end.connection.equipmentId });
    });
  }
  sure.forEach((list, groupId) => {
    if (list.every((s) => s.forward === list[0].forward)) result.set(groupId, list[0]);
    else conflicts.add(groupId);
  });

  // 2. Deducido por la red
  // Una válvula cerrada corta el paso: cada tubería que llega a ella termina en un punto propio, ciego
  const vertexOf = (end: PipeRunEnd, groupId: string, index: number): string =>
    end.kind === 'equipment' && input.roleOf(end.connection.equipmentId) === 'closed' ? `closed:${end.connection.equipmentId}:${groupId}` : pointOf(end, groupId, index);
  const edges = [...groups.endsOf].filter(([, ends]) => ends.length === 2).map(([groupId, ends]) => ({ groupId, u: vertexOf(ends[0].end, groupId, 0), v: vertexOf(ends[1].end, groupId, 1) }));
  const adjacency = new Map<string, { groupId: string; other: string }[]>();
  for (const e of edges) {
    adjacency.set(e.u, [...(adjacency.get(e.u) ?? []), { groupId: e.groupId, other: e.v }]);
    adjacency.set(e.v, [...(adjacency.get(e.v) ?? []), { groupId: e.groupId, other: e.u }]);
  }
  const degree = (vertex: string) => adjacency.get(vertex)?.length ?? 0;
  const roleOfVertex = (vertex: string) => (vertex.startsWith('equipment:') ? input.roleOf(vertex.slice('equipment:'.length)) : null);
  const isSourceVertex = (vertex: string) => roleOfVertex(vertex) === 'source';
  /**
   * Destino (salida de la red): un extremo que no es pozo, ni válvula (una válvula con una sola tubería es un extremo
   * ciego), ni válvula cerrada, ni equipo neutro.
   */
  const isSinkVertex = (vertex: string) => !vertex.startsWith('closed:') && roleOfVertex(vertex) === null && degree(vertex) === 1;
  const side = (start: string, skipGroup: string) => {
    const seen = new Set([start]);
    const queue = [start];
    const sources: string[] = [];
    let sink = false;
    while (queue.length) {
      const vertex = queue.pop()!;
      if (isSourceVertex(vertex)) sources.push(vertex.slice('equipment:'.length));
      if (isSinkVertex(vertex)) sink = true;
      for (const { groupId, other } of adjacency.get(vertex) ?? []) {
        if (groupId === skipGroup || seen.has(other)) continue;
        seen.add(other);
        queue.push(other);
      }
    }
    return { seen, sources, sink };
  };
  for (const e of edges) {
    if (result.has(e.groupId) || conflicts.has(e.groupId) || e.u === e.v) continue;
    const a = side(e.u, e.groupId);
    if (a.seen.has(e.v)) continue; // en un anillo los dos lados se tocan: no se deduce
    const b = side(e.v, e.groupId);
    if (a.sources.length > 0 && !a.sink && b.sink) result.set(e.groupId, { forward: true, reason: { kind: 'network', sources: a.sources } });
    else if (b.sources.length > 0 && !b.sink && a.sink) result.set(e.groupId, { forward: false, reason: { kind: 'network', sources: b.sources } });
  }

  // 3. Hacia la salida más cercana: cada punto se mide (por el largo de las tuberías) hasta el destino más cercano y el
  // fluido avanza hacia donde esa distancia baja. Sirve también en los anillos, donde la regla anterior no decide.
  const lengthOf = new Map([...groups.runsOf].map(([groupId, runs]) => [groupId, runs.reduce((sum, run) => sum + pathLength(run), 0)]));
  const { distance, outletOf } = distancesToSinks([...adjacency.keys()].filter(isSinkVertex), adjacency, lengthOf);
  for (const e of edges) {
    if (result.has(e.groupId) || conflicts.has(e.groupId) || e.u === e.v) continue;
    const du = distance.get(e.u);
    const dv = distance.get(e.v);
    if (du === undefined || dv === undefined || Math.abs(du - dv) < 1e-6) continue;
    const forward = du > dv;
    // Un ramal ciego (hacia un pozo abandonado o una válvula cerrada, sin pozos aguas arriba) no lleva flujo
    if (side(forward ? e.u : e.v, e.groupId).sources.length === 0) continue;
    result.set(e.groupId, { forward, reason: { kind: 'outlet', outlet: outletOf.get(forward ? e.v : e.u)! } });
  }

  // 4. Balance en tes y nodos
  const directionAt = (groupId: string, vertex: string): 'in' | 'out' | null => {
    const flow = result.get(groupId);
    const e = edges.find((x) => x.groupId === groupId);
    if (!flow || !e) return null;
    const into = flow.forward ? e.v : e.u;
    return into === vertex ? 'in' : 'out';
  };
  for (let changed = true; changed; ) {
    changed = false;
    adjacency.forEach((incident, vertex) => {
      if (!(vertex.startsWith('junction:') || vertex.startsWith('node:')) || incident.length < 2) return;
      const unknown = incident.filter((x) => !result.has(x.groupId) && !conflicts.has(x.groupId));
      if (unknown.length !== 1 || incident.some((x) => conflicts.has(x.groupId))) return;
      const known = incident.filter((x) => result.has(x.groupId)).map((x) => directionAt(x.groupId, vertex));
      const allIn = known.every((d) => d === 'in');
      const allOut = known.every((d) => d === 'out');
      if (!allIn && !allOut) return;
      const e = edges.find((x) => x.groupId === unknown[0].groupId)!;
      // Si todas entran, la que falta sale de este punto; si todas salen, entra
      const leaves = allIn;
      const forward = leaves ? e.u === vertex : e.v === vertex;
      result.set(e.groupId, { forward, reason: { kind: 'balance', junctionId: vertex } });
      changed = true;
    });
  }
  return result;
}

/**
 * Distancia (por el largo de las tuberías) de cada punto al destino más cercano, y cuál es (Dijkstra con varios
 * orígenes). No se atraviesan los puntos ciegos (válvulas cerradas): son extremos.
 */
function distancesToSinks(
  sinks: string[],
  adjacency: ReadonlyMap<string, { groupId: string; other: string }[]>,
  lengthOf: ReadonlyMap<string, number>,
): { distance: Map<string, number>; outletOf: Map<string, string> } {
  const distance = new Map(sinks.map((s) => [s, 0]));
  const outletOf = new Map(sinks.map((s) => [s, s]));
  const done = new Set<string>();
  const pending = new Set(sinks);
  while (pending.size > 0) {
    let vertex = '';
    let best = Infinity;
    for (const v of pending) if (distance.get(v)! < best) (best = distance.get(v)!), (vertex = v);
    pending.delete(vertex);
    done.add(vertex);
    for (const { groupId, other } of adjacency.get(vertex) ?? []) {
      if (done.has(other) || other.startsWith('closed:')) continue;
      const d = best + (lengthOf.get(groupId) ?? 0);
      if (d < (distance.get(other) ?? Infinity)) {
        distance.set(other, d);
        outletOf.set(other, outletOf.get(vertex)!);
        pending.add(other);
      }
    }
  }
  return { distance, outletOf };
}

function pathLength(run: PipeRun): number {
  return run.segments.reduce((sum, s) => sum + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y), 0);
}

/** Punto de la red de un extremo: equipo, unión o nodo; un extremo libre es un punto propio (un borde de la red). */
function pointOf(end: PipeRunEnd, groupId: string, index: number): string {
  switch (end.kind) {
    case 'equipment':
      return `equipment:${end.connection.equipmentId}`;
    case 'junction':
      return `junction:${end.junctionId}`;
    case 'node':
      return `node:${end.nodeId}`;
    default:
      return `free:${groupId}:${index}`;
  }
}

/** Tubería y sentido (respecto de su inicio→fin) de la flecha: el tramo paralelo más cercano que pasa por ella. */
function nearestParallel(arrow: FlowArrowPx, runs: readonly PipeRun[], tolerance: number): { run: PipeRun; along: boolean } | null {
  const center = { x: arrow.tip.x - (arrow.direction.x * arrow.length) / 2, y: arrow.tip.y - (arrow.direction.y * arrow.length) / 2 };
  const maxDistance = arrow.length + tolerance;
  let best: { run: PipeRun; along: boolean; distance: number } | null = null;
  for (const run of runs) {
    for (const segment of run.segments) {
      const d = { x: segment.to.x - segment.from.x, y: segment.to.y - segment.from.y };
      const length = Math.hypot(d.x, d.y);
      if (length < 1e-6) continue;
      const unit = { x: d.x / length, y: d.y / length };
      const cos = dot(unit, arrow.direction);
      // La flecha de un símbolo (p. ej. sobre la diagonal de una válvula check) vale por su proyección sobre la tubería
      if (Math.abs(cos) < (arrow.equipmentId ? CHECK_ALIGNED_COS : ARROW_PARALLEL_COS)) continue;
      const t = Math.min(length, Math.max(0, (center.x - segment.from.x) * unit.x + (center.y - segment.from.y) * unit.y));
      const distance = Math.hypot(center.x - (segment.from.x + unit.x * t), center.y - (segment.from.y + unit.y * t));
      if (distance <= maxDistance && (!best || distance < best.distance)) best = { run, along: cos > 0, distance };
    }
  }
  return best;
}

/** Dirección unitaria con la que el tubo avanza hacia ese extremo (px). */
function inwardDirection(run: PipeRun, which: 'start' | 'end'): DiagramPoint | null {
  const segment = which === 'end' ? run.segments[run.segments.length - 1] : run.segments[0];
  if (!segment) return null;
  const v = which === 'end' ? { x: segment.to.x - segment.from.x, y: segment.to.y - segment.from.y } : { x: segment.from.x - segment.to.x, y: segment.from.y - segment.to.y };
  const length = Math.hypot(v.x, v.y);
  return length > 1e-6 ? { x: v.x / length, y: v.y / length } : null;
}

const dot = (a: DiagramPoint, b: DiagramPoint) => a.x * b.x + a.y * b.y;
