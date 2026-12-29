import { DiagramArrow2D, DiagramPoint, DiagramRect, DiagramSegment2D } from './diagram-svg.models';
import { endpointInward } from './diagram-topology';
import { ArrowEnd, ConnectionConfidence, DiagramTopology, EquipmentConnection } from './diagram-topology.models';

/**
 * Distancias en píxeles del diagrama. En los diagramas medidos, las flechas que se juntan o terminan sobre otra quedan
 * a 1.5 px o menos (la punta se detiene antes del destino); algunas quedan a 6–8 px pero apuntan a la otra tubería.
 */
export const JOIN_DISTANCE_PX = 3;
const INFERRED_JOIN_PX = 10;
/** Coseno mínimo entre la dirección de la flecha y la dirección hacia el tramo para deducir la unión (~30°). */
const INFERRED_JOIN_MIN_COS = 0.85;
const QUAD_SAMPLES = 24;

/** En qué termina cada lado de una tubería continua. */
export type PipeRunEnd =
  | { kind: 'equipment'; connection: EquipmentConnection }
  | { kind: 'junction'; junctionId: string }
  /** Nodo del P&ID: ahí cambia la corriente, así que la tubería termina y del otro lado empieza otra. */
  | { kind: 'node'; nodeId: string }
  | { kind: 'free' };

/** Punto donde las tuberías siempre terminan (un nodo del P&ID), con su id. */
export interface PipeStop {
  id: string;
  point: DiagramPoint;
}

/** Tuberías que terminan en un nodo del P&ID. */
export interface PipeNodeLinks {
  id: string;
  point: DiagramPoint;
  runIds: string[];
}

export interface PipeNetworkOptions {
  /** Nodos del P&ID: las tuberías que llegan a ellos terminan ahí (ni se unen en una continuación ni se cruzan). */
  stops?: PipeStop[];
}

/** Tubería continua: una o varias flechas seguidas (o partes de una flecha cortada por una unión). */
export interface PipeRun {
  id: string;
  arrowIds: string[];
  /** Tramos en orden, en píxeles; si el sentido es coherente, de aguas arriba a aguas abajo. */
  segments: DiagramSegment2D[];
  start: PipeRunEnd;
  end: PipeRunEnd;
  color: string;
  strokeWidth: number;
  activeId: string | null;
  /** false si sus flechas apuntan en sentidos opuestos (p. ej. dos puntas enfrentadas). */
  flowConsistent: boolean;
}

/** Punto donde se juntan tres o más tuberías (T, cruz o colector). */
export interface PipeJunction {
  id: string;
  point: DiagramPoint;
  degree: number;
  confidence: ConnectionConfidence;
  /** Une solo dos tuberías que no se pudieron fundir en una (distinto color o grosor): lleva un codo, no una te. */
  elbow?: boolean;
}

/**
 * Punto donde dos tuberías se cruzan sin unirse: las dos siguen de largo, así que en 3D una pasa por debajo de la otra.
 * En un P&ID las líneas que se cruzan no están conectadas; solo hay unión cuando una de ellas termina en la otra (te).
 */
export interface PipeCrossing {
  id: string;
  point: DiagramPoint;
  runIds: [string, string];
  /**
   * La tubería que el dibujo deja cortada en el cruce (el hueco que marca que pasa por detrás), si se sabe: con hueco
   * en las dos, o sin hueco (se cruzan en medio de sus tramos), null.
   */
  brokenRunId: string | null;
}

export interface PipeNetwork {
  runs: PipeRun[];
  junctions: PipeJunction[];
  crossings: PipeCrossing[];
  /** Cada nodo del P&ID con las tuberías que terminan en él. */
  nodes: PipeNodeLinks[];
  /** Extremos que no llegan a ningún equipo ni a otra tubería. */
  freeEnds: DiagramPoint[];
}

/**
 * La red sin las tuberías que tienen un extremo libre (no llegan a ningún equipo, nodo ni otra tubería por ese lado):
 * no se dibujan. Se quitan una sola vez, sin repetir: una tubería que queda sola en una unión después de quitar la otra
 * se conserva. Las uniones, los cruces y los nodos dejan de nombrar las tuberías quitadas; una unión que queda con menos
 * de dos tuberías deja de ser unión (no lleva pieza de te).
 */
export function withoutDanglingRuns(network: PipeNetwork): PipeNetwork & { removed: PipeRun[] } {
  const dangling = (run: PipeRun) => run.start.kind === 'free' || run.end.kind === 'free';
  const removed = network.runs.filter(dangling);
  if (removed.length === 0) return { ...network, removed };
  const runs = network.runs.filter((run) => !dangling(run));
  const kept = new Set(runs.map((run) => run.id));
  const runsAt = new Map<string, number>();
  for (const run of runs)
    for (const end of [run.start, run.end]) if (end.kind === 'junction') runsAt.set(end.junctionId, (runsAt.get(end.junctionId) ?? 0) + 1);
  return {
    runs,
    junctions: network.junctions.filter((j) => (runsAt.get(j.id) ?? 0) >= 2).map((j) => ({ ...j, degree: runsAt.get(j.id)! })),
    crossings: network.crossings.filter((c) => c.runIds.every((id) => kept.has(id))),
    nodes: network.nodes.map((n) => ({ ...n, runIds: n.runIds.filter((id) => kept.has(id)) })),
    freeEnds: [],
    removed,
  };
}

/**
 * La red sin los lazos encerrados en un equipo: una tubería cuyos dos extremos llegan al mismo equipo y cuyo recorrido
 * no sale de la caja de ese equipo (más `margin`) es un trazo dibujado dentro o junto al símbolo, no una conexión. Un
 * lazo que sale del equipo y vuelve (una recirculación) se conserva. `enclosed` son las quitadas.
 */
export function withoutEnclosedLoops<T extends PipeNetwork>(
  network: T,
  rectOf: (equipmentId: string) => DiagramRect | null | undefined,
  margin = JOIN_DISTANCE_PX,
): T & { enclosed: PipeRun[] } {
  const isEnclosed = (run: PipeRun): boolean => {
    if (run.start.kind !== 'equipment' || run.end.kind !== 'equipment') return false;
    if (run.start.connection.equipmentId !== run.end.connection.equipmentId) return false;
    const rect = rectOf(run.start.connection.equipmentId);
    if (!rect) return false;
    const inside = (p: DiagramPoint) => p.x >= rect.x - margin && p.x <= rect.x + rect.width + margin && p.y >= rect.y - margin && p.y <= rect.y + rect.height + margin;
    return run.segments.every((s) => inside(s.from) && inside(s.to) && (s.type !== 'quad' || inside(s.control)));
  };
  const enclosed = network.runs.filter(isEnclosed);
  if (enclosed.length === 0) return { ...network, enclosed };
  const gone = new Set(enclosed.map((run) => run.id));
  return {
    ...network,
    runs: network.runs.filter((run) => !gone.has(run.id)),
    crossings: network.crossings.filter((c) => c.runIds.every((id) => !gone.has(id))),
    nodes: network.nodes.map((n) => ({ ...n, runIds: n.runIds.filter((id) => !gone.has(id)) })),
    enclosed,
  };
}

/**
 * Una unión a la que llegan solo dos tuberías (p. ej. una te que perdió su ramal al quitar las tuberías con extremo
 * libre) no es una unión: es una esquina de una misma tubería. Las dos se unen en una sola (la esquina se dibuja con el
 * codo de cualquier quiebre) y la unión desaparece, también en cadena. Si son de distinto grosor o color (otra capa),
 * se dejan separadas y la unión queda marcada como codo (`elbow`): se dibuja una pieza de codo, no una te.
 */
export function mergeTwoWayJunctions<T extends PipeNetwork>(network: T): T {
  let runs = [...network.runs];
  const renamed = new Map<string, string>(); // tubería absorbida → la que la absorbió
  const merged = new Set<string>();
  const elbows = new Set<string>();
  for (const junction of network.junctions) {
    const at = (end: PipeRunEnd) => end.kind === 'junction' && end.junctionId === junction.id;
    const ends = runs.flatMap((run) => [run.start, run.end].filter(at).map(() => run));
    if (ends.length !== 2 || ends[0] === ends[1]) continue;
    const [a, b] = ends;
    if (a.strokeWidth !== b.strokeWidth || a.color !== b.color) {
      elbows.add(junction.id);
      continue;
    }
    // a termina en la unión y b empieza en ella
    const first = at(a.end) ? a : reverseRun(a);
    const second = at(b.start) ? b : reverseRun(b);
    const joined: PipeRun = {
      ...first,
      id: a.id,
      arrowIds: [...first.arrowIds, ...second.arrowIds],
      segments: [...first.segments, ...second.segments],
      end: second.end,
      flowConsistent: first.flowConsistent && second.flowConsistent,
    };
    runs = runs.filter((run) => run !== b).map((run) => (run === a ? joined : run));
    renamed.set(b.id, a.id);
    merged.add(junction.id);
  }
  if (merged.size === 0 && elbows.size === 0) return network;

  const finalId = (id: string): string => {
    let current = id;
    while (renamed.has(current)) current = renamed.get(current)!;
    return current;
  };
  return {
    ...network,
    runs,
    junctions: network.junctions.filter((j) => !merged.has(j.id)).map((j) => (elbows.has(j.id) ? { ...j, elbow: true } : j)),
    crossings: network.crossings.map((c) => ({
      ...c,
      runIds: c.runIds.map(finalId) as [string, string],
      brokenRunId: c.brokenRunId === null ? null : finalId(c.brokenRunId),
    })),
    nodes: network.nodes.map((n) => ({ ...n, runIds: [...new Set(n.runIds.map(finalId))] })),
  };
}

function reverseRun(run: PipeRun): PipeRun {
  return { ...run, segments: reverseSegments(run.segments), start: run.end, end: run.start };
}

/** Dos tramos que salen de un nodo son la misma línea recta si se desvían menos de ~10° de quedar opuestos. */
const STRAIGHT_THROUGH_COS = -Math.cos((10 * Math.PI) / 180);

type NodeKind = 'equipment' | 'free' | 'joint' | 'stop';

interface NetworkNode {
  id: string;
  kind: NodeKind;
  point: DiagramPoint;
  confidence: ConnectionConfidence;
  connection?: EquipmentConnection;
  /** Nodo del P&ID en el que terminan las tuberías ('stop'). */
  stopId?: string;
  /** Extremos de piezas que llegan a este nodo. */
  pieceEnds: { pieceId: string; end: ArrowEnd }[];
}

interface Piece {
  id: string;
  arrow: DiagramArrow2D;
  segments: DiagramSegment2D[];
  startNode: string;
  endNode: string;
}

interface FreeArrowEnd {
  arrowId: string;
  end: ArrowEnd;
  point: DiagramPoint;
}

interface Cut {
  segmentIndex: number;
  t: number;
  point: DiagramPoint;
  nodeId: string;
}

/**
 * Une las flechas en tuberías continuas y detecta las uniones: extremos libres que coinciden (continuación si son
 * dos, unión si son más) y extremos que terminan sobre el tramo de otra flecha (que se corta en ese punto). Los
 * extremos que llegan a una unión se llevan al punto exacto de la unión.
 */
export function buildPipeNetwork(arrows: DiagramArrow2D[], topology: DiagramTopology, options: PipeNetworkOptions = {}): PipeNetwork {
  const stops = options.stops ?? [];
  const stopNodeIds = new Map<string, string>();
  const pipeArrows = arrows.filter((arrow) => topology.pipeArrowIds.has(arrow.id));
  const arrowById = new Map(pipeArrows.map((arrow) => [arrow.id, arrow]));
  const connectionByEnd = new Map(topology.connections.map((c) => [endKey(c.arrowId, c.end), c]));
  const nodes = new Map<string, NetworkNode>();
  const nodeByEnd = new Map<string, string>();
  const cutsByArrow = new Map<string, Cut[]>();
  const addNode = (node: Omit<NetworkNode, 'pieceEnds'>) => {
    nodes.set(node.id, { ...node, pieceEnds: [] });
    return node.id;
  };

  // Extremos unidos a un equipo: cada uno es su propio nodo
  topology.connections.forEach((connection) => {
    if (!arrowById.has(connection.arrowId)) return;
    const id = addNode({ id: `eq:${endKey(connection.arrowId, connection.end)}`, kind: 'equipment', point: connection.point, confidence: connection.confidence, connection });
    nodeByEnd.set(endKey(connection.arrowId, connection.end), id);
  });

  // Extremos libres que coinciden entre sí
  const freeEnds: FreeArrowEnd[] = pipeArrows.flatMap((arrow) =>
    (['start', 'end'] as const)
      .filter((end) => !connectionByEnd.has(endKey(arrow.id, end)))
      .map((end) => ({ arrowId: arrow.id, end, point: end === 'start' ? arrow.start : arrow.end })),
  );
  const clusters = clusterEnds(freeEnds);

  clusters.forEach((members, index) => {
    const memberArrows = new Set(members.map((m) => m.arrowId));
    const centroid = average(members.map((m) => m.point));
    // En un nodo del P&ID las tuberías terminan, lleguen las que lleguen
    const stop = stops.find((s) => distance(s.point, centroid) <= JOIN_DISTANCE_PX);
    if (stop) {
      let id = stopNodeIds.get(stop.id);
      if (!id) {
        id = addNode({ id: `node:${stop.id}`, kind: 'stop', point: stop.point, confidence: 'attached', stopId: stop.id });
        stopNodeIds.set(stop.id, id);
      }
      members.forEach((m) => nodeByEnd.set(endKey(m.arrowId, m.end), id));
      return;
    }
    const host = findHost(centroid, members, pipeArrows, memberArrows, arrowById);
    if (members.length === 1 && !host) {
      const id = addNode({ id: `free:${endKey(members[0].arrowId, members[0].end)}`, kind: 'free', point: members[0].point, confidence: 'attached' });
      nodeByEnd.set(endKey(members[0].arrowId, members[0].end), id);
      return;
    }
    const id = addNode({ id: `j${index}`, kind: 'joint', point: host?.point ?? centroid, confidence: host?.confidence ?? 'attached' });
    members.forEach((m) => nodeByEnd.set(endKey(m.arrowId, m.end), id));
    if (host) {
      const cuts = cutsByArrow.get(host.arrowId) ?? [];
      cuts.push({ segmentIndex: host.segmentIndex, t: host.t, point: host.point, nodeId: id });
      cutsByArrow.set(host.arrowId, cuts);
    }
  });

  // Piezas: cada flecha, cortada donde otra termina sobre ella
  const pieces = new Map<string, Piece>();
  pipeArrows.forEach((arrow) => {
    const cuts = (cutsByArrow.get(arrow.id) ?? []).sort((a, b) => a.segmentIndex - b.segmentIndex || a.t - b.t);
    const parts = splitSegments(arrow.segments, cuts);
    const boundaries = [nodeByEnd.get(endKey(arrow.id, 'start'))!, ...cuts.map((cut) => cut.nodeId), nodeByEnd.get(endKey(arrow.id, 'end'))!];
    parts.forEach((segments, i) => {
      const piece: Piece = { id: `${arrow.id}#${i}`, arrow, segments, startNode: boundaries[i], endNode: boundaries[i + 1] };
      pieces.set(piece.id, piece);
      nodes.get(piece.startNode)!.pieceEnds.push({ pieceId: piece.id, end: 'start' });
      nodes.get(piece.endNode)!.pieceEnds.push({ pieceId: piece.id, end: 'end' });
    });
  });

  // Cada extremo que llega a una unión o continuación va al punto exacto del nodo
  nodes.forEach((node) => {
    if (node.kind !== 'joint' && node.kind !== 'stop') return;
    node.pieceEnds.forEach(({ pieceId, end }) => moveEndpoint(pieces.get(pieceId)!.segments, end, node.point));
  });

  // Dos líneas rectas que se encuentran y siguen de largo no se unen: cada una pasa por el punto sin cortarse
  const crossingNodes = splitCrossings(nodes, pieces);

  const isPassThrough = (node: NetworkNode) => node.kind === 'joint' && node.pieceEnds.length === 2;
  const runOfPiece = new Map<string, string>();
  const runs = walkRuns(nodes, pieces, isPassThrough, runOfPiece);
  const runIds = new Set(runs.map((run) => run.id));

  const junctions: PipeJunction[] = [...nodes.values()]
    .filter((node) => node.kind === 'joint' && node.pieceEnds.length >= 3)
    .map((node) => ({ id: node.id, point: node.point, degree: node.pieceEnds.length, confidence: node.confidence }));

  const crossings: PipeCrossing[] = [];
  crossingNodes.forEach((crossing) => {
    const [a, b] = crossing.lines.map((line) => runOfPiece.get(line.pieceIds[0]));
    if (!a || !b || a === b || !runIds.has(a) || !runIds.has(b)) return;
    // La línea cortada es la que llega en dos flechas distintas; la otra es una sola flecha cortada por el cruce
    const broken = crossing.lines.map((line, i) => (line.sameArrow ? null : [a, b][i])).filter((id) => id !== null);
    crossings.push({ id: `x${crossings.length}`, point: crossing.point, runIds: [a, b], brokenRunId: broken.length === 1 ? broken[0] : null });
  });
  crossings.push(...segmentCrossings(runs, crossings, crossings.length));

  const atStop = (end: PipeRunEnd, id: string) => end.kind === 'node' && end.nodeId === id;
  const nodeLinks: PipeNodeLinks[] = [...nodes.values()]
    .filter((node) => node.kind === 'stop')
    .map((node) => ({ id: node.stopId!, point: node.point, runIds: runs.filter((r) => atStop(r.start, node.stopId!) || atStop(r.end, node.stopId!)).map((r) => r.id) }));

  return {
    runs,
    junctions,
    crossings,
    nodes: nodeLinks,
    freeEnds: [...nodes.values()].filter((node) => node.kind === 'free').map((node) => node.point),
  };
}

interface CrossingNode {
  point: DiagramPoint;
  /** Las dos líneas que pasan por el cruce: sus piezas y si son la misma flecha cortada en el cruce. */
  lines: { pieceIds: [string, string]; sameArrow: boolean }[];
}

/**
 * Un nodo con cuatro piezas que forman dos líneas rectas (dos pares opuestos) es un cruce: se reemplaza por dos nodos de
 * paso, uno por línea, para que cada una siga como una sola tubería.
 */
function splitCrossings(nodes: Map<string, NetworkNode>, pieces: Map<string, Piece>): CrossingNode[] {
  const result: CrossingNode[] = [];
  [...nodes.values()].forEach((node) => {
    if (node.kind !== 'joint' || node.pieceEnds.length !== 4) return;
    // Una pieza con sus dos extremos en el mismo nodo (un anillo) no es un cruce
    if (new Set(node.pieceEnds.map((e) => e.pieceId)).size !== 4) return;
    const directions = node.pieceEnds.map(({ pieceId, end }) => leavingDirection(pieces.get(pieceId)!.segments, end));
    if (directions.some((d) => !d)) return;
    const pairs = straightPairs(directions as DiagramPoint[]);
    if (!pairs) return;

    const lines = pairs.map((pair, i) => {
      const ends = pair.map((index) => node.pieceEnds[index]);
      const id = `${node.id}:x${i}`;
      nodes.set(id, { ...node, id, pieceEnds: ends });
      ends.forEach(({ pieceId, end }) => {
        const piece = pieces.get(pieceId)!;
        if (end === 'start') piece.startNode = id;
        else piece.endNode = id;
      });
      const [first, second] = ends.map((e) => pieces.get(e.pieceId)!.arrow.id);
      return { pieceIds: [ends[0].pieceId, ends[1].pieceId] as [string, string], sameArrow: first === second };
    });
    nodes.delete(node.id);
    result.push({ point: node.point, lines });
  });
  return result;
}

/** Las cuatro direcciones agrupadas en dos pares opuestos (dos líneas rectas), o null si no se puede. */
function straightPairs(directions: DiagramPoint[]): [[number, number], [number, number]] | null {
  const cos = (i: number, j: number) => directions[i].x * directions[j].x + directions[i].y * directions[j].y;
  for (const [a, b, c, d] of [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]) {
    if (cos(a, b) <= STRAIGHT_THROUGH_COS && cos(c, d) <= STRAIGHT_THROUGH_COS) return [[a, b], [c, d]];
  }
  return null;
}

/** Dirección unitaria con la que la pieza sale del nodo por ese extremo. */
function leavingDirection(segments: DiagramSegment2D[], end: ArrowEnd): DiagramPoint | null {
  if (!segments.length) return null;
  const segment = end === 'start' ? segments[0] : segments[segments.length - 1];
  const from = end === 'start' ? segment.from : segment.to;
  const toward = segment.type === 'quad' ? segment.control : end === 'start' ? segment.to : segment.from;
  const v = { x: toward.x - from.x, y: toward.y - from.y };
  return Math.hypot(v.x, v.y) > 1e-6 ? normalize(v) : null;
}

/**
 * Tuberías que se cruzan en medio de sus tramos rectos (sin hueco en el dibujo). No cuenta un cruce a menos de
 * JOIN_DISTANCE_PX de un extremo de la tubería ni uno ya registrado.
 */
function segmentCrossings(runs: PipeRun[], known: PipeCrossing[], firstIndex: number): PipeCrossing[] {
  type Line = { runId: string; a: DiagramPoint; b: DiagramPoint; minX: number; maxX: number };
  const lines: Line[] = runs.flatMap((run) =>
    run.segments
      .filter((s) => s.type === 'line')
      .map((s) => ({ runId: run.id, a: s.from, b: s.to, minX: Math.min(s.from.x, s.to.x), maxX: Math.max(s.from.x, s.to.x) })),
  );
  lines.sort((p, q) => p.minX - q.minX);
  const endsOf = new Map(runs.map((run) => [run.id, [run.segments[0].from, run.segments[run.segments.length - 1].to]]));
  const nearEnd = (runId: string, p: DiagramPoint) => endsOf.get(runId)!.some((e) => distance(e, p) <= JOIN_DISTANCE_PX);
  const found: PipeCrossing[] = [];
  const isKnown = (p: DiagramPoint, a: string, b: string) =>
    [...known, ...found].some((c) => c.runIds.includes(a) && c.runIds.includes(b) && distance(c.point, p) <= JOIN_DISTANCE_PX);

  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    for (let k = i + 1; k < lines.length && lines[k].minX <= s.maxX; k++) {
      const t = lines[k];
      if (t.runId === s.runId) continue;
      const p = properIntersection(s.a, s.b, t.a, t.b);
      if (!p || nearEnd(s.runId, p) || nearEnd(t.runId, p) || isKnown(p, s.runId, t.runId)) continue;
      found.push({ id: `x${firstIndex + found.length}`, point: p, runIds: [s.runId, t.runId], brokenRunId: null });
    }
  }
  return found;
}

/** Punto donde los segmentos se cortan atravesándose (no si solo se tocan en un extremo o son paralelos). */
function properIntersection(a: DiagramPoint, b: DiagramPoint, c: DiagramPoint, d: DiagramPoint): DiagramPoint | null {
  if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return null;
  const orient = (o: DiagramPoint, p: DiagramPoint, q: DiagramPoint) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (!(d1 * d2 < 0 && d3 * d4 < 0)) return null;
  const t = d1 / (d1 - d2);
  return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
}

/** Agrupa los extremos libres a JOIN_DISTANCE_PX o menos entre sí (también en cadena). */
function clusterEnds(ends: FreeArrowEnd[]): FreeArrowEnd[][] {
  const parent = ends.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      if (distance(ends[i].point, ends[j].point) <= JOIN_DISTANCE_PX) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, FreeArrowEnd[]>();
  ends.forEach((end, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), end]));
  return [...groups.values()];
}

interface Host {
  arrowId: string;
  segmentIndex: number;
  t: number;
  point: DiagramPoint;
  confidence: ConnectionConfidence;
}

/**
 * Flecha sobre cuyo tramo termina el grupo: la más cercana a JOIN_DISTANCE_PX, o (para un extremo suelto) a
 * INFERRED_JOIN_PX si la flecha apunta hacia ella. No cuenta si el punto cae en el extremo de esa flecha.
 */
function findHost(
  point: DiagramPoint,
  members: FreeArrowEnd[],
  arrows: DiagramArrow2D[],
  memberArrows: Set<string>,
  arrowById: Map<string, DiagramArrow2D>,
): Host | null {
  let best: (Host & { distance: number }) | null = null;
  for (const arrow of arrows) {
    if (memberArrows.has(arrow.id)) continue;
    const projection = projectOnArrow(point, arrow);
    if (!projection) continue;
    if (distance(projection.point, arrow.start) <= JOIN_DISTANCE_PX || distance(projection.point, arrow.end) <= JOIN_DISTANCE_PX) continue;

    let confidence: ConnectionConfidence | null = null;
    if (projection.distance <= JOIN_DISTANCE_PX) confidence = 'attached';
    else if (members.length === 1 && projection.distance <= INFERRED_JOIN_PX) {
      const member = members[0];
      const inward = endpointInward(arrowById.get(member.arrowId)!, member.end);
      const toward = normalize({ x: projection.point.x - member.point.x, y: projection.point.y - member.point.y });
      if (inward.x * toward.x + inward.y * toward.y >= INFERRED_JOIN_MIN_COS) confidence = 'inferred';
    }
    if (!confidence) continue;
    const candidate = { arrowId: arrow.id, ...projection, confidence };
    if (!best || (candidate.confidence === 'attached' && best.confidence !== 'attached') || (candidate.confidence === best.confidence && candidate.distance < best.distance)) {
      best = candidate;
    }
  }
  return best;
}

/** Punto más cercano sobre los tramos de la flecha: tramo, parámetro t (0..1) dentro de él, punto y distancia. */
export function projectOnArrow(point: DiagramPoint, arrow: DiagramArrow2D): { segmentIndex: number; t: number; point: DiagramPoint; distance: number } | null {
  let best: { segmentIndex: number; t: number; point: DiagramPoint; distance: number } | null = null;
  arrow.segments.forEach((segment, segmentIndex) => {
    const candidates: { t: number; point: DiagramPoint }[] = [];
    if (segment.type === 'line') {
      const dx = segment.to.x - segment.from.x;
      const dy = segment.to.y - segment.from.y;
      const length2 = dx * dx + dy * dy;
      const t = length2 ? Math.max(0, Math.min(1, ((point.x - segment.from.x) * dx + (point.y - segment.from.y) * dy) / length2)) : 0;
      candidates.push({ t, point: { x: segment.from.x + t * dx, y: segment.from.y + t * dy } });
    } else {
      for (let i = 0; i <= QUAD_SAMPLES; i++) {
        const t = i / QUAD_SAMPLES;
        candidates.push({ t, point: quadPoint(segment, t) });
      }
    }
    candidates.forEach((candidate) => {
      const d = distance(point, candidate.point);
      if (!best || d < best.distance) best = { segmentIndex, t: candidate.t, point: candidate.point, distance: d };
    });
  });
  return best;
}

/** Corta los tramos en los puntos indicados (ordenados), conservando las curvas (subdivisión de De Casteljau). */
export function splitSegments(segments: DiagramSegment2D[], cuts: { segmentIndex: number; t: number; point: DiagramPoint }[]): DiagramSegment2D[][] {
  const parts: DiagramSegment2D[][] = [];
  let current: DiagramSegment2D[] = [];
  let cutIndex = 0;
  segments.forEach((original, segmentIndex) => {
    let segment = original;
    let consumed = 0; // parte del tramo original ya cortada
    while (cutIndex < cuts.length && cuts[cutIndex].segmentIndex === segmentIndex) {
      const cut = cuts[cutIndex++];
      const local = consumed < 1 ? (cut.t - consumed) / (1 - consumed) : 0;
      const [before, after] = splitSegment(segment, Math.max(0, Math.min(1, local)), cut.point);
      if (before) current.push(before);
      parts.push(current);
      current = [];
      segment = after;
      consumed = cut.t;
    }
    current.push(segment);
  });
  parts.push(current);
  return parts.map((part) => part.filter((s) => distance(s.from, s.to) > 1e-6));
}

function splitSegment(segment: DiagramSegment2D, t: number, at: DiagramPoint): [DiagramSegment2D | null, DiagramSegment2D] {
  if (segment.type === 'line') return [{ type: 'line', from: segment.from, to: at }, { type: 'line', from: at, to: segment.to }];
  const c1 = lerp(segment.from, segment.control, t);
  const c2 = lerp(segment.control, segment.to, t);
  return [
    { type: 'quad', from: segment.from, control: c1, to: at },
    { type: 'quad', from: at, control: c2, to: segment.to },
  ];
}

function moveEndpoint(segments: DiagramSegment2D[], end: ArrowEnd, point: DiagramPoint): void {
  if (!segments.length) return;
  if (end === 'start') segments[0] = { ...segments[0], from: point };
  else segments[segments.length - 1] = { ...segments[segments.length - 1], to: point };
}

/**
 * Recorre la red desde cada nodo que no es una simple continuación (equipo, extremo libre o unión) atravesando las
 * continuaciones, y arma una tubería por recorrido. Si todas sus flechas van al revés del recorrido, se invierte para
 * que vaya en el sentido del flujo.
 */
function walkRuns(
  nodes: Map<string, NetworkNode>,
  pieces: Map<string, Piece>,
  isPassThrough: (node: NetworkNode) => boolean,
  runOfPiece: Map<string, string>,
): PipeRun[] {
  const visited = new Set<string>();
  const runs: PipeRun[] = [];

  const walk = (startNode: NetworkNode, first: { pieceId: string; end: ArrowEnd }) => {
    const segments: DiagramSegment2D[] = [];
    const arrowIds: string[] = [];
    const orientations: boolean[] = [];
    const lengthByColor = new Map<string, number>();
    let node = startNode;
    let step: { pieceId: string; end: ArrowEnd } | undefined = first;
    while (step && !visited.has(step.pieceId)) {
      const piece: Piece = pieces.get(step.pieceId)!;
      visited.add(piece.id);
      runOfPiece.set(piece.id, `run-${runs.length}`);
      const forward = step.end === 'start';
      segments.push(...(forward ? piece.segments : reverseSegments(piece.segments)));
      if (!arrowIds.includes(piece.arrow.id)) arrowIds.push(piece.arrow.id);
      const pieceLength = piece.segments.reduce((sum, sg) => sum + Math.hypot(sg.to.x - sg.from.x, sg.to.y - sg.from.y), 0);
      lengthByColor.set(piece.arrow.color, (lengthByColor.get(piece.arrow.color) ?? 0) + pieceLength);
      if (piece.arrow.hasHead) orientations.push(forward);
      node = nodes.get(forward ? piece.endNode : piece.startNode)!;
      step = isPassThrough(node) ? node.pieceEnds.find((e): boolean => e.pieceId !== piece.id) : undefined;
    }

    const allBackward = orientations.length > 0 && orientations.every((o) => !o);
    const flowConsistent = orientations.every((o) => o === orientations[0]);
    const firstArrow = pieces.get(first.pieceId)!.arrow;
    const run: PipeRun = {
      id: `run-${runs.length}`,
      arrowIds,
      segments: allBackward ? reverseSegments(segments) : segments,
      start: runEnd(allBackward ? node : startNode),
      end: runEnd(allBackward ? startNode : node),
      // Varias líneas seguidas de distinto color son una sola tubería: lleva el color de la que más recorrido tiene
      // (p. ej. el de la línea, no el de la salida corta del pozo)
      color: [...lengthByColor].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [firstArrow.color, lengthByColor.get(firstArrow.color) ?? 0] as [string, number])[0],
      strokeWidth: Math.max(...arrowIds.map((id) => [...pieces.values()].find((p) => p.arrow.id === id)!.arrow.strokeWidth)),
      activeId: firstArrow.activeId,
      flowConsistent,
    };
    runs.push(run);
  };

  nodes.forEach((node) => {
    if (isPassThrough(node)) return;
    node.pieceEnds.forEach((pieceEnd) => {
      if (!visited.has(pieceEnd.pieceId)) walk(node, pieceEnd);
    });
  });
  // Lo que queda son anillos formados solo por continuaciones
  pieces.forEach((piece) => {
    if (!visited.has(piece.id)) walk(nodes.get(piece.startNode)!, { pieceId: piece.id, end: 'start' });
  });

  return runs.filter((run) => run.segments.length > 0);

  function runEnd(node: NetworkNode): PipeRunEnd {
    if (node.kind === 'equipment' && node.connection) return { kind: 'equipment', connection: node.connection };
    if (node.kind === 'joint') return { kind: 'junction', junctionId: node.id };
    if (node.kind === 'stop') return { kind: 'node', nodeId: node.stopId! };
    return { kind: 'free' };
  }
}

function reverseSegments(segments: DiagramSegment2D[]): DiagramSegment2D[] {
  return [...segments].reverse().map((s) => (s.type === 'quad' ? { type: 'quad', from: s.to, control: s.control, to: s.from } : { type: 'line', from: s.to, to: s.from }));
}

function quadPoint(s: { from: DiagramPoint; control: DiagramPoint; to: DiagramPoint }, t: number): DiagramPoint {
  const u = 1 - t;
  return { x: u * u * s.from.x + 2 * u * t * s.control.x + t * t * s.to.x, y: u * u * s.from.y + 2 * u * t * s.control.y + t * t * s.to.y };
}

function lerp(a: DiagramPoint, b: DiagramPoint, t: number): DiagramPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function average(points: DiagramPoint[]): DiagramPoint {
  return { x: points.reduce((s, p) => s + p.x, 0) / points.length, y: points.reduce((s, p) => s + p.y, 0) / points.length };
}

function normalize(v: DiagramPoint): DiagramPoint {
  const length = Math.hypot(v.x, v.y);
  return length > 0 ? { x: v.x / length, y: v.y / length } : { x: 0, y: 0 };
}

function distance(a: DiagramPoint, b: DiagramPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function endKey(arrowId: string, end: ArrowEnd): string {
  return `${arrowId}:${end}`;
}
