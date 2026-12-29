import { PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';

/**
 * Papel de un equipo en la red, sin contar si está cerrado: origen del fluido (un pozo productor), neutro (un pozo
 * abandonado o inyector: ni origen ni salida), válvula (deja pasar; con una sola tubería es un extremo ciego) o null
 * (cualquier otro equipo: si es un extremo de la red, es una salida).
 */
export type ClosureRole = 'source' | 'neutral' | 'valve' | null;

export interface ClosureInput {
  runs: readonly Pick<PipeRun, 'id' | 'start' | 'end'>[];
  roleOf: (equipmentId: string) => ClosureRole;
  /** Válvulas que ya están cerradas en el plano. */
  closedBefore: (equipmentId: string) => boolean;
  /** Válvulas que se cierran en la simulación. */
  closing: ReadonlySet<string>;
}

/** Lo que cambia en la red al cerrar las válvulas de la simulación, respecto de como está el plano. */
export interface ClosureImpact {
  /** Pozos (ids de equipo) que tenían salida y se quedan sin ninguna ruta hacia una. */
  isolatedWells: string[];
  /** Tuberías 3D (ids de recorrido) que llevaban fluido de algún pozo a una salida y dejan de llevarlo. */
  deadRuns: string[];
  /** Salidas de la red (ids de equipo) que recibían de algún pozo y dejan de recibir. */
  dryOutlets: string[];
}

interface Edge {
  runId: string;
  u: string;
  v: string;
}

interface NetworkState {
  /** Pozos con alguna ruta hacia una salida. */
  wellsWithOutlet: Set<string>;
  /** Tuberías por las que puede pasar fluido de un pozo a una salida. */
  flowingRuns: Set<string>;
  /** Salidas (equipos) a las que llega algún pozo. */
  fedOutlets: Set<string>;
}

/**
 * Impacto de cerrar válvulas, por conectividad: la red es un grafo (tuberías = tramos; equipos, tes y nodos = puntos)
 * en el que una válvula cerrada no deja pasar. Un pozo queda aislado si pierde toda ruta hacia una salida (si hay un
 * anillo u otro camino, no queda aislado); una tubería queda sin flujo si deja de estar entre un pozo y una salida.
 * Se compara la red como está en el plano (con sus válvulas ya cerradas) contra la red con la simulación.
 */
export function closureImpact(input: ClosureInput): ClosureImpact {
  const before = networkState(input, (id) => input.closedBefore(id));
  const after = networkState(input, (id) => input.closedBefore(id) || input.closing.has(id));
  return {
    isolatedWells: [...before.wellsWithOutlet].filter((id) => !after.wellsWithOutlet.has(id)),
    deadRuns: [...before.flowingRuns].filter((id) => !after.flowingRuns.has(id)),
    dryOutlets: [...before.fedOutlets].filter((id) => !after.fedOutlets.has(id)),
  };
}

function networkState(input: ClosureInput, isClosed: (equipmentId: string) => boolean): NetworkState {
  // Cada tubería que llega a una válvula cerrada termina en un punto propio, ciego
  const vertexOf = (end: PipeRunEnd, runId: string, index: number): string => {
    switch (end.kind) {
      case 'equipment':
        return isClosed(end.connection.equipmentId) ? `closed:${end.connection.equipmentId}:${runId}` : `equipment:${end.connection.equipmentId}`;
      case 'junction':
        return `junction:${end.junctionId}`;
      case 'node':
        return `node:${end.nodeId}`;
      default:
        return `free:${runId}:${index}`;
    }
  };
  const edges: Edge[] = input.runs.map((run) => ({ runId: run.id, u: vertexOf(run.start, run.id, 0), v: vertexOf(run.end, run.id, 1) }));
  const adjacency = new Map<string, { runId: string; other: string }[]>();
  for (const e of edges) {
    adjacency.set(e.u, [...(adjacency.get(e.u) ?? []), { runId: e.runId, other: e.v }]);
    adjacency.set(e.v, [...(adjacency.get(e.v) ?? []), { runId: e.runId, other: e.u }]);
  }
  const equipmentOf = (vertex: string) => (vertex.startsWith('equipment:') ? vertex.slice('equipment:'.length) : null);
  const isSource = (vertex: string) => {
    const id = equipmentOf(vertex);
    return id !== null && input.roleOf(id) === 'source';
  };
  /** Salida: un extremo de la red que no es pozo, ni válvula (ciega), ni válvula cerrada (igual que en el sentido del flujo). */
  const isSink = (vertex: string) => {
    if (vertex.startsWith('closed:') || (adjacency.get(vertex)?.length ?? 0) !== 1) return false;
    const id = equipmentOf(vertex);
    return id === null || input.roleOf(id) === null;
  };

  /** Lo que se alcanza desde un punto sin pasar por una tubería dada. */
  const reach = (start: string, skipRun: string | null) => {
    const seen = new Set([start]);
    const queue = [start];
    let source = false;
    let sink = false;
    while (queue.length > 0) {
      const vertex = queue.pop()!;
      source ||= isSource(vertex);
      sink ||= isSink(vertex);
      for (const { runId, other } of adjacency.get(vertex) ?? []) {
        if (runId === skipRun || seen.has(other)) continue;
        seen.add(other);
        queue.push(other);
      }
    }
    return { seen, source, sink };
  };

  const state: NetworkState = { wellsWithOutlet: new Set(), flowingRuns: new Set(), fedOutlets: new Set() };
  // Por componente conexa: sus pozos tienen salida (y sus salidas reciben) si la componente tiene de las dos cosas
  const visited = new Set<string>();
  for (const vertex of adjacency.keys()) {
    if (visited.has(vertex)) continue;
    const component = reach(vertex, null);
    component.seen.forEach((v) => visited.add(v));
    if (!component.source || !component.sink) continue;
    for (const v of component.seen) {
      const id = equipmentOf(v);
      if (id === null) continue;
      if (isSource(v)) state.wellsWithOutlet.add(id);
      else if (isSink(v)) state.fedOutlets.add(id);
    }
  }
  // Por tubería: lleva fluido si de un lado hay un pozo y del otro una salida; en un anillo (sus dos lados se tocan por
  // otro camino), si su componente tiene pozo y salida
  for (const e of edges) {
    const a = reach(e.u, e.runId);
    if (a.seen.has(e.v)) {
      if (a.source && a.sink) state.flowingRuns.add(e.runId);
      continue;
    }
    const b = reach(e.v, e.runId);
    if ((a.source && b.sink) || (b.source && a.sink)) state.flowingRuns.add(e.runId);
  }
  return state;
}

/** Válvula de la simulación, con su nombre. */
export interface ClosureNamed {
  id: string;
  name: string;
}

/** Tubería teórica que queda sin flujo (o la línea de flujo de un pozo aislado), para verla en 3D. */
export interface ClosurePipe {
  runId: string;
  name: string;
  entityIds: string[];
}

/** Impacto de la simulación con nombres, para mostrarlo y exportarlo. */
export interface ClosureReport {
  valves: ClosureNamed[];
  /** Pozos que quedan sin salida, con su línea de flujo (si se sabe). */
  wells: (ClosureNamed & { flowline: ClosurePipe | null })[];
  pipes: ClosurePipe[];
  outlets: ClosureNamed[];
}

/**
 * Colores de la simulación en la vista 3D: la válvula cerrada y el pozo sin salida se tiñen (brillo sobre su modelo); la
 * tubería sin flujo se pinta de gris liso, porque un tinte sumado a su color no se distinguiría.
 */
export const CLOSURE_COLORS = { valve: '#dc2626', well: '#f97316', pipe: '#6b7280' } as const;

/** Filas del reporte para exportar: una por válvula cerrada, pozo sin salida, tubería sin flujo y salida sin flujo. */
export function closureReportRows(report: ClosureReport): string[][] {
  return [
    ...report.valves.map((v) => ['Válvula cerrada', v.name, '']),
    ...report.wells.map((w) => ['Pozo sin salida', w.name, w.flowline?.name ?? '']),
    ...report.pipes.map((p) => ['Tubería sin flujo', p.name, '']),
    ...report.outlets.map((o) => ['Salida que deja de recibir', o.name, '']),
  ];
}
