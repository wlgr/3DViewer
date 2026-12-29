import { PipeCrossing } from '../../../shared/diagram-3d/diagram-pipe-network';
import type { Size3 } from './diagram-3d-layout';
import { PipeSegment3 } from './diagram-3d-pipe-path';
import type { RoutedPipe } from './diagram-3d-pipe-routing';

/** Espacio libre entre los dos tubos en un cruce (m). */
export const CROSSING_CLEARANCE = 0.05;
/** Por debajo de esto (m, parte inferior del tubo) el desvío quedaría en el suelo: la línea pasa por encima. */
export const MIN_GROUND_CLEARANCE = 0.05;
/** Distancia en planta (m) a la que el cruce todavía cae sobre el tramo de una tubería. */
const ON_PIPE_TOLERANCE = 0.02;
/** Alrededor del desvío no van soportes (de ninguna de las dos tuberías): el poste chocaría con el otro tubo (m). */
const SUPPORT_KEEP_OUT = 0.3;
const LEVEL = 1e-3;

export interface CrossingContext {
  pxToMeters: number;
  diameterOf(strokeWidth: number): number;
}

export interface CrossedPipes {
  pipes: RoutedPipe[];
  /** Cruces resueltos con un desvío (los que no tenían espacio quedan como estaban). */
  resolved: number;
  /** Puntos en planta cerca de un desvío: ahí no van soportes. */
  blocked: (x: number, z: number) => boolean;
}

/** Cruce sobre un tramo recto horizontal de la tubería: el tramo y la distancia en planta desde su inicio. */
interface Hit {
  segmentIndex: number;
  along: number;
  length: number;
  y: number;
}

/** Desvío de una tubería en un tramo recto: baja (o sube) a `y` entre `flatFrom` y `flatTo` con rampas a 45°. */
interface Dip {
  runId: string;
  segmentIndex: number;
  flatFrom: number;
  flatTo: number;
  /** Altura del tramo recto y radio de la tubería que se desvía. */
  baseY: number;
  radius: number;
  /** Altura y separación (radios + holgura) de cada tubería que cruza. */
  others: { y: number; gap: number }[];
  segmentLength: number;
}

/**
 * Las tuberías que se cruzan sin unirse no pueden atravesarse: en cada cruce una de las dos baja con dos rampas a 45°,
 * pasa por debajo de la otra y vuelve a su altura. Se desvía la que el dibujo deja cortada; si no se sabe, la más
 * delgada y, a igual diámetro, la más corta (las troncales siguen rectas). Si el desvío quedaría en el suelo, pasa por
 * encima; si no cabe en su tramo recto (por un codo, una unión o un equipo cerca), se prueba con la otra. Varios cruces
 * seguidos en el mismo tramo comparten un solo desvío.
 */
export function resolveCrossings(input: RoutedPipe[], crossings: PipeCrossing[], context: CrossingContext): CrossedPipes {
  // La línea cortada por el cruce llega en dos tramos que terminan en él: se unen para que el cruce quede dentro de uno
  const crossed = new Set(crossings.flatMap((c) => c.runIds));
  const pipes = input.map((pipe) => (crossed.has(pipe.id) ? { ...pipe, path: joinStraight(pipe.path) } : pipe));
  const byId = new Map(pipes.map((pipe) => [pipe.id, pipe]));
  const radiusOf = (pipe: RoutedPipe) => context.diameterOf(pipe.strokeWidth) / 2;
  const dips: Dip[] = [];

  crossings.forEach((crossing) => {
    const [a, b] = crossing.runIds.map((id) => byId.get(id));
    if (!a || !b) return;
    const point = { x: crossing.point.x * context.pxToMeters, z: crossing.point.y * context.pxToMeters };
    const order = moverFirst(crossing, a, b, radiusOf);
    for (const [mover, other] of [order, [order[1], order[0]]]) {
      const hit = locate(mover.path, point);
      if (!hit) continue;
      const radius = radiusOf(mover);
      const gap = radius + radiusOf(other) + CROSSING_CLEARANCE;
      const dip: Dip = {
        runId: mover.id,
        segmentIndex: hit.segmentIndex,
        flatFrom: hit.along - gap,
        flatTo: hit.along + gap,
        baseY: hit.y,
        radius,
        others: [{ y: heightAt(other.path, point) ?? hit.y, gap }],
        segmentLength: hit.length,
      };
      if (!fits(dip)) continue;
      dips.push(dip);
      return;
    }
  });

  const merged = mergeDips(dips);
  const byRun = new Map<string, Dip[]>();
  merged.forEach((dip) => byRun.set(dip.runId, [...(byRun.get(dip.runId) ?? []), dip]));

  const zones: { from: Size3; to: Size3 }[] = [];
  const result = pipes.map((pipe, index) => {
    const runDips = byRun.get(pipe.id);
    if (!runDips) return input[index];
    const path: PipeSegment3[] = [];
    pipe.path.forEach((segment, index) => {
      const onSegment = runDips.filter((d) => d.segmentIndex === index).sort((p, q) => p.flatFrom - q.flatFrom);
      if (!onSegment.length || segment.type !== 'line') {
        path.push(segment);
        return;
      }
      const at = (along: number, y: number): Size3 => {
        const t = along / onSegment[0].segmentLength;
        return { x: segment.from.x + (segment.to.x - segment.from.x) * t, y, z: segment.from.z + (segment.to.z - segment.from.z) * t };
      };
      const points: Size3[] = [segment.from];
      onSegment.forEach((dip) => {
        const y = dipHeight(dip);
        const ramp = Math.abs(dip.baseY - y);
        const entry = at(dip.flatFrom - ramp, dip.baseY);
        const exit = at(dip.flatTo + ramp, dip.baseY);
        points.push(entry, at(dip.flatFrom, y), at(dip.flatTo, y), exit);
        zones.push({ from: entry, to: exit });
      });
      points.push(segment.to);
      for (let i = 1; i < points.length; i++) path.push({ type: 'line', from: points[i - 1], to: points[i] });
    });
    return { ...pipe, path };
  });

  return {
    pipes: result,
    resolved: merged.reduce((sum, dip) => sum + dip.others.length, 0),
    blocked: (x, z) => zones.some((zone) => planDistanceToSegment({ x, z }, zone.from, zone.to) <= SUPPORT_KEEP_OUT),
  };
}

/** [la que se desvía, la otra]: la cortada en el dibujo; si no, la más delgada; a igual diámetro, la más corta. */
function moverFirst(crossing: PipeCrossing, a: RoutedPipe, b: RoutedPipe, radiusOf: (p: RoutedPipe) => number): [RoutedPipe, RoutedPipe] {
  if (crossing.brokenRunId === a.id) return [a, b];
  if (crossing.brokenRunId === b.id) return [b, a];
  const ra = radiusOf(a);
  const rb = radiusOf(b);
  if (Math.abs(ra - rb) > 1e-6) return ra < rb ? [a, b] : [b, a];
  return planLength(a.path) <= planLength(b.path) ? [a, b] : [b, a];
}

/**
 * Altura del tramo bajo el cruce: por debajo de todas las tuberías que cruza o, si ahí tocaría el suelo, por encima de
 * todas.
 */
function dipHeight(dip: Dip): number {
  const below = Math.min(...dip.others.map((o) => o.y - o.gap));
  if (below - dip.radius >= MIN_GROUND_CLEARANCE) return below;
  return Math.max(...dip.others.map((o) => o.y + o.gap));
}

/** El desvío con sus rampas cabe en el tramo recto, dejando lugar para los codos de sus extremos. */
function fits(dip: Dip): boolean {
  const ramp = Math.abs(dip.baseY - dipHeight(dip));
  const margin = dip.radius * 2;
  return dip.flatFrom - ramp >= margin && dip.flatTo + ramp <= dip.segmentLength - margin;
}

/** Une los desvíos del mismo tramo que se tocan o quedan tan cerca que no cabría el tramo recto entre ellos. */
function mergeDips(dips: Dip[]): Dip[] {
  const groups = new Map<string, Dip[]>();
  dips.forEach((dip) => {
    const key = `${dip.runId}|${dip.segmentIndex}`;
    groups.set(key, [...(groups.get(key) ?? []), dip]);
  });
  const result: Dip[] = [];
  groups.forEach((group) => {
    group.sort((p, q) => p.flatFrom - q.flatFrom);
    let current: Dip | null = null;
    for (const dip of group) {
      if (current) {
        const currentEnd = current.flatTo + Math.abs(current.baseY - dipHeight(current));
        const nextStart = dip.flatFrom - Math.abs(dip.baseY - dipHeight(dip));
        if (nextStart - currentEnd < current.radius * 2) {
          const joined: Dip = { ...current, flatTo: Math.max(current.flatTo, dip.flatTo), others: [...current.others, ...dip.others] };
          // Si al unirlos ya no cabe, se queda solo el primero
          if (fits(joined)) current = joined;
          continue;
        }
        result.push(current);
      }
      current = dip;
    }
    if (current) result.push(current);
  });
  return result;
}

/** Tramo recto horizontal de la tubería que pasa por el punto (en planta), con el punto dentro del tramo. */
function locate(path: PipeSegment3[], point: { x: number; z: number }): Hit | null {
  let best: (Hit & { distance: number }) | null = null;
  path.forEach((segment, segmentIndex) => {
    if (segment.type !== 'line' || Math.abs(segment.to.y - segment.from.y) > LEVEL) return;
    const projection = projectPlan(point, segment.from, segment.to);
    if (!projection || projection.distance > ON_PIPE_TOLERANCE) return;
    if (projection.along <= 0 || projection.along >= projection.length) return;
    if (!best || projection.distance < best.distance) best = { segmentIndex, along: projection.along, length: projection.length, y: segment.from.y, distance: projection.distance };
  });
  return best;
}

/** Altura de la tubería sobre el punto (en planta), o null si no pasa por él. */
function heightAt(path: PipeSegment3[], point: { x: number; z: number }): number | null {
  for (const segment of path) {
    if (segment.type !== 'line') continue;
    const projection = projectPlan(point, segment.from, segment.to);
    if (!projection || projection.distance > ON_PIPE_TOLERANCE) continue;
    // La proyección es sobre la recta del tramo: un tramo alineado pero lejos (p. ej. la boquilla) no pasa por el punto
    if (projection.along < -ON_PIPE_TOLERANCE || projection.along > projection.length + ON_PIPE_TOLERANCE) continue;
    const t = Math.min(1, Math.max(0, projection.along / projection.length));
    return segment.from.y + (segment.to.y - segment.from.y) * t;
  }
  return null;
}

function projectPlan(point: { x: number; z: number }, from: Size3, to: Size3): { along: number; length: number; distance: number } | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-9) return null;
  const along = ((point.x - from.x) * dx + (point.z - from.z) * dz) / length;
  const distance = Math.abs((point.x - from.x) * dz - (point.z - from.z) * dx) / length;
  return { along, length, distance };
}

function planDistanceToSegment(point: { x: number; z: number }, from: Size3, to: Size3): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length2 = dx * dx + dz * dz;
  const t = length2 > 0 ? Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.z - from.z) * dz) / length2)) : 0;
  return Math.hypot(point.x - (from.x + t * dx), point.z - (from.z + t * dz));
}

/** Un vértice a menos de esto (m) de la recta entre sus vecinos no es un codo: se quita. */
const STRAIGHT_TOLERANCE = 0.01;

/** Une los tramos rectos horizontales seguidos que siguen en línea (un vértice en medio de una recta no es un codo). */
function joinStraight(path: PipeSegment3[]): PipeSegment3[] {
  const result: PipeSegment3[] = [];
  for (const segment of path) {
    const previous = result[result.length - 1];
    if (previous?.type === 'line' && segment.type === 'line' && inLine(previous, segment)) {
      result[result.length - 1] = { type: 'line', from: previous.from, to: segment.to };
    } else result.push(segment);
  }
  return result;
}

function inLine(a: PipeSegment3, b: PipeSegment3): boolean {
  const level = [a.from.y, a.to.y, b.to.y].every((y) => Math.abs(y - a.from.y) <= LEVEL);
  const forward = (a.to.x - a.from.x) * (b.to.x - b.from.x) + (a.to.z - a.from.z) * (b.to.z - b.from.z) > 0;
  return level && forward && planDistanceToSegment(a.to, a.from, b.to) <= STRAIGHT_TOLERANCE;
}

function planLength(path: PipeSegment3[]): number {
  return path.reduce((sum, s) => sum + Math.hypot(s.to.x - s.from.x, s.to.z - s.from.z), 0);
}
