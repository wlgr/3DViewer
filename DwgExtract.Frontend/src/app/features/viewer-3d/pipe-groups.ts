import { PipeNetwork, PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';

/**
 * Tubería "teórica": las tuberías 3D por las que pasa la misma corriente sin cambiar. Se cortan donde cambia el fluido
 * (nodos del P&ID, uniones con otra corriente, equipos de proceso) y siguen a través de lo que no lo cambia: las
 * válvulas en línea (equipos con exactamente dos tuberías) y las esquinas entre dos tuberías de distinto color. Al
 * seleccionar una tubería se selecciona su tubería teórica completa.
 */
export interface PipeGroups {
  /** id de la tubería 3D → id de su tubería teórica (el de su primera tubería en la red). */
  groupOf: ReadonlyMap<string, string>;
  /** id de la tubería teórica → sus tuberías 3D, en el orden de la red. */
  runsOf: ReadonlyMap<string, readonly PipeRun[]>;
  /** id de la tubería teórica → sus extremos hacia afuera (los que no unen dos de sus tuberías). */
  endsOf: ReadonlyMap<string, readonly { runId: string; end: PipeRunEnd }[]>;
  /**
   * id de la tubería 3D → su inicio→fin va en el sentido de su tubería teórica (del primer extremo de `endsOf` al
   * segundo).
   */
  forwardOf: ReadonlyMap<string, boolean>;
}

/**
 * @param passThrough el equipo no cambia el fluido (p. ej. una válvula): sus dos tuberías son la misma tubería teórica.
 */
export function theoreticalPipes(network: Pick<PipeNetwork, 'runs' | 'junctions'>, passThrough: (equipmentId: string) => boolean): PipeGroups {
  const runs = network.runs;
  const elbowIds = new Set(network.junctions.filter((j) => j.elbow).map((j) => j.id));
  const parent = runs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a: number, b: number) => {
    const [ra, rb] = [find(a), find(b)];
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  // Puntos donde se encuentran exactamente dos extremos que no cambian el fluido
  const linkOf = (end: PipeRunEnd): string | null =>
    end.kind === 'equipment' && passThrough(end.connection.equipmentId)
      ? `equipment:${end.connection.equipmentId}`
      : end.kind === 'junction' && elbowIds.has(end.junctionId)
        ? `junction:${end.junctionId}`
        : null;
  const endsAt = new Map<string, number[]>();
  runs.forEach((run, i) =>
    [run.start, run.end].forEach((end) => {
      const link = linkOf(end);
      if (link) endsAt.set(link, [...(endsAt.get(link) ?? []), i]);
    }),
  );
  const internal = new Set<string>();
  endsAt.forEach((list, link) => {
    if (list.length !== 2 || list[0] === list[1]) return;
    union(list[0], list[1]);
    internal.add(link);
  });

  const groupOf = new Map<string, string>();
  const runsOf = new Map<string, PipeRun[]>();
  const endsOf = new Map<string, { runId: string; end: PipeRunEnd }[]>();
  runs.forEach((run, i) => {
    const groupId = runs[find(i)].id;
    groupOf.set(run.id, groupId);
    runsOf.set(groupId, [...(runsOf.get(groupId) ?? []), run]);
    const outer = [run.start, run.end].filter((end) => {
      const link = linkOf(end);
      return !link || !internal.has(link);
    });
    endsOf.set(groupId, [...(endsOf.get(groupId) ?? []), ...outer.map((end) => ({ runId: run.id, end }))]);
  });

  // Orientación de cada tubería dentro de la teórica: se recorre la cadena desde su primer extremo hacia afuera
  const forwardOf = new Map<string, boolean>();
  const runIndex = new Map(runs.map((run, i) => [run.id, i]));
  endsOf.forEach((outer, groupId) => {
    if (outer.length === 0) return;
    let current = runs[runIndex.get(outer[0].runId)!];
    let forward = outer[0].end === current.start;
    for (let guard = 0; guard <= (runsOf.get(groupId)?.length ?? 0); guard++) {
      if (forwardOf.has(current.id)) break;
      forwardOf.set(current.id, forward);
      const link = linkOf(forward ? current.end : current.start);
      if (!link || !internal.has(link)) break;
      const next = endsAt.get(link)!.map((i) => runs[i]).find((run) => run !== current);
      if (!next) break;
      forward = linkOf(next.start) === link;
      current = next;
    }
  });
  return { groupOf, runsOf, endsOf, forwardOf };
}

/**
 * Papel de un equipo en el sentido del flujo: un pozo productor es el origen; un pozo abandonado, inactivo, seco o
 * inyector no es ni origen ni destino (neutro); cualquier otro equipo, null.
 */
export function wellRole(component: { symbol: string | null; symbolLabel?: string | null; groupKey: string }, figure: string | null): 'source' | 'neutral' | null {
  const name = [component.symbolLabel, component.symbol, component.groupKey].filter(Boolean).join(' ');
  const isWell = figure === 'pozo' || /POZO/i.test(name);
  if (!isWell) return null;
  return /ABANDON|INACTIV|SECO|INYECT/i.test(name) ? 'neutral' : 'source';
}

/** Las figuras del catálogo que son válvulas (no cambian el fluido): valvula, valvula2, valvula circular, valvulacorte… */
export function isValveFigure(figure: string | null): boolean {
  return !!figure && /^valvula/i.test(figure.trim());
}
