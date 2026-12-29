import { PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import type { GroupFlow } from './flow-direction';
import type { PipeGroups } from './pipe-groups';

/** Lo que se recorre desde un punto de la red siguiendo el sentido del flujo (o contra él). */
export interface FlowTrace {
  /** Tuberías teóricas recorridas, de la más cercana a la más lejana. */
  pipes: string[];
  /** Puntos alcanzados ("equipment:<id>", "node:<id>", "junction:<id>"), del más cercano al más lejano. */
  points: string[];
  /** Puntos donde el recorrido termina: aguas arriba, los orígenes; aguas abajo, las salidas. */
  ends: string[];
  /** Tuberías sin sentido conocido que tocan lo recorrido: más allá puede haber más. */
  unknownBorder: number;
}

/** Una línea de flujo (la tubería que sale de un pozo) y el tramo donde desemboca. */
export interface FlowlineRow {
  /** Tubería teórica de la línea de flujo. */
  flowline: string;
  wellId: string;
  /** Tubería teórica donde desemboca (el primer tramo aguas abajo que no es una línea de flujo); null si no se sabe. */
  segment: string | null;
  /** La línea de flujo llega directo a este nodo ("node:<id>"), no a un tramo. */
  intoNode: string | null;
}

/**
 * Las líneas de flujo de un conjunto de tuberías (p. ej. las de aguas arriba de un nodo): una tubería es línea de flujo
 * si sale de un pozo (con sentido conocido, el flujo sale de él; sin sentido, basta con que un extremo sea un pozo). Su
 * segmento es el tramo en el que desemboca: en el punto donde termina, la tubería que sigue aguas abajo y no es otra
 * línea de flujo (si dos líneas de flujo se juntan, ambas desembocan en el tramo que sale de esa unión).
 */
export function flowlineRows(
  groups: Pick<PipeGroups, 'endsOf'>,
  flows: ReadonlyMap<string, GroupFlow>,
  pipes: readonly string[],
  isWell: (equipmentId: string) => boolean,
): FlowlineRow[] {
  const wellOf = (end: PipeRunEnd) => (end.kind === 'equipment' && isWell(end.connection.equipmentId) ? end.connection.equipmentId : null);
  /** Pozo del que sale la tubería y punto donde termina; null si no es una línea de flujo. */
  const flowlineOf = (groupId: string): { wellId: string; to: string } | null => {
    const ends = groups.endsOf.get(groupId);
    if (!ends || ends.length !== 2) return null;
    const flow = flows.get(groupId);
    const candidates = flow ? [flow.forward ? 0 : 1] : [0, 1];
    for (const i of candidates) {
      const wellId = wellOf(ends[i].end);
      const to = pointKey(ends[1 - i].end);
      if (wellId && to) return { wellId, to };
    }
    return null;
  };
  // Tuberías que tocan cada punto, con su sentido respecto de él
  const atPoint = new Map<string, { groupId: string; leaves: boolean | null }[]>();
  groups.endsOf.forEach((ends, groupId) => {
    if (ends.length !== 2) return;
    const flow = flows.get(groupId);
    ends.forEach((e, i) => {
      const point = pointKey(e.end);
      if (!point) return;
      // Sale de este punto si el flujo va de este extremo al otro
      const leaves = flow ? flow.forward === (i === 0) : null;
      atPoint.set(point, [...(atPoint.get(point) ?? []), { groupId, leaves }]);
    });
  });

  const rows: FlowlineRow[] = [];
  for (const groupId of pipes) {
    const flowline = flowlineOf(groupId);
    if (!flowline) continue;
    if (flowline.to.startsWith('node:')) {
      rows.push({ flowline: groupId, wellId: flowline.wellId, segment: null, intoNode: flowline.to });
      continue;
    }
    const others = (atPoint.get(flowline.to) ?? []).filter((x) => x.groupId !== groupId && !flowlineOf(x.groupId));
    // El que sale del punto; sin sentido conocido, el único tramo que queda
    const leaving = others.filter((x) => x.leaves === true);
    const segment = leaving.length === 1 ? leaving[0].groupId : leaving.length === 0 && others.filter((x) => x.leaves === null).length === 1 ? others.find((x) => x.leaves === null)!.groupId : null;
    rows.push({ flowline: groupId, wellId: flowline.wellId, segment, intoNode: null });
  }
  return rows;
}

/** Punto de la red de un extremo de tubería; un extremo libre no es un punto (no se recorre). */
export function pointKey(end: PipeRunEnd): string | null {
  switch (end.kind) {
    case 'equipment':
      return `equipment:${end.connection.equipmentId}`;
    case 'junction':
      return `junction:${end.junctionId}`;
    case 'node':
      return `node:${end.nodeId}`;
    default:
      return null;
  }
}

/**
 * Recorre la red desde `start` a favor del flujo ('down', aguas abajo) o en contra ('up', aguas arriba), por las
 * tuberías teóricas con sentido conocido. No sigue más allá de los puntos bloqueados (p. ej. una válvula cerrada). Se
 * recorre en anchura: el orden es de lo más cercano a lo más lejano.
 */
export function traceFlow(
  groups: Pick<PipeGroups, 'endsOf'>,
  flows: ReadonlyMap<string, GroupFlow>,
  start: string,
  direction: 'up' | 'down',
  isBlocked: (point: string) => boolean = () => false,
): FlowTrace {
  // Aristas dirigidas en el sentido del recorrido, y las tuberías sin sentido de cada punto
  const next = new Map<string, { groupId: string; to: string }[]>();
  const unknownAt = new Map<string, string[]>();
  groups.endsOf.forEach((ends, groupId) => {
    if (ends.length !== 2) return;
    const [u, v] = ends.map((e) => pointKey(e.end));
    if (!u || !v) return;
    const flow = flows.get(groupId);
    if (!flow) {
      for (const p of [u, v]) unknownAt.set(p, [...(unknownAt.get(p) ?? []), groupId]);
      return;
    }
    const [from, to] = flow.forward ? [u, v] : [v, u];
    const [a, b] = direction === 'down' ? [from, to] : [to, from];
    next.set(a, [...(next.get(a) ?? []), { groupId, to: b }]);
  });

  const seen = new Set([start]);
  const pipes: string[] = [];
  const points: string[] = [];
  const ends: string[] = [];
  const unknown = new Set<string>(unknownAt.get(start) ?? []);
  const queue = [start];
  while (queue.length > 0) {
    const point = queue.shift()!;
    const out = point !== start && isBlocked(point) ? [] : (next.get(point) ?? []);
    if (point !== start && out.length === 0) ends.push(point);
    for (const { groupId, to } of out) {
      if (!pipes.includes(groupId)) pipes.push(groupId);
      if (seen.has(to)) continue;
      seen.add(to);
      points.push(to);
      (unknownAt.get(to) ?? []).forEach((g) => unknown.add(g));
      queue.push(to);
    }
  }
  return { pipes, points, ends, unknownBorder: unknown.size };
}
