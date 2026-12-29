import type { Size3 } from './diagram-3d-layout';
import { PipeSegment3, polyline } from './diagram-3d-pipe-path';
import type { PlanBox, RoutedPipe } from './diagram-3d-pipe-routing';

/** Espacio libre (m) entre la tubería que rodea un equipo y su modelo, además del radio del tubo; como mínimo un diámetro. */
export const BYPASS_CLEARANCE = 0.1;
/** Una tubería atraviesa un equipo si entra a su caja al menos esto (m): un roce no hace falta rodearlo. */
const MIN_INSIDE = 1e-3;
const LEVEL = 1e-3;

/** Lo que ocupa un equipo: su planta y su alto (m). */
export interface BypassObstacle {
  id: string;
  box: PlanBox;
  bottom: number;
  top: number;
}

export interface BypassContext {
  diameterOf(strokeWidth: number): number;
  /** Equipos a los que llega la tubería (por sus extremos): esos no se rodean. */
  connectedOf(pipeId: string): ReadonlySet<string>;
}

/**
 * Una tubería que pasa junto a un equipo sin terminar en él no lo atraviesa: el tramo recto que cruza su modelo se
 * reemplaza por un rodeo en U por el costado más cercano, a la misma altura y separado del modelo. Así la línea del P&ID
 * que roza un símbolo (p. ej. el círculo de un pozo) sigue de largo en 3D. Solo se rodean tramos rectos horizontales
 * que entran y salen del equipo; uno que empieza o termina dentro de él se deja como está.
 */
export function bypassEquipment(pipes: RoutedPipe[], obstacles: readonly BypassObstacle[], context: BypassContext): { pipes: RoutedPipe[]; bypassed: number } {
  let bypassed = 0;
  const result = pipes.map((pipe) => {
    const connected = context.connectedOf(pipe.id);
    const diameter = context.diameterOf(pipe.strokeWidth);
    const margin = diameter / 2 + Math.max(BYPASS_CLEARANCE, diameter);
    const candidates = obstacles.filter((o) => !connected.has(o.id));
    if (candidates.length === 0) return pipe;
    let changed = false;
    const path: PipeSegment3[] = [];
    for (const segment of pipe.path) {
      if (segment.type !== 'line' || Math.abs(segment.from.y - segment.to.y) > LEVEL) {
        path.push(segment);
        continue;
      }
      const points = detour(segment.from, segment.to, candidates, margin, diameter / 2);
      if (points.length === 2) path.push(segment);
      else {
        path.push(...polyline(points));
        changed = true;
        bypassed++;
      }
    }
    return changed ? { ...pipe, path } : pipe;
  });
  return { pipes: result, bypassed };
}

/**
 * Puntos del tramo `from`→`to` rodeando los equipos que atraviesa (en orden de avance). Sin equipos en el camino,
 * `[from, to]`.
 */
export function detour(from: Size3, to: Size3, obstacles: readonly BypassObstacle[], margin: number, radius: number): Size3[] {
  const points: Size3[] = [from];
  let start = from;
  // Cada rodeo deja el resto del tramo fuera de ese equipo: se busca el siguiente desde ahí
  for (let guard = 0; guard < obstacles.length; guard++) {
    const hit = firstCrossing(start, to, obstacles, margin, radius);
    if (!hit) break;
    const { box, enter, exit } = hit;
    const alongX = Math.abs(to.x - start.x) >= Math.abs(to.z - start.z);
    // Por el costado más cercano al tramo, en el eje perpendicular a su avance
    const middle = { x: (enter.x + exit.x) / 2, z: (enter.z + exit.z) / 2 };
    const corners = alongX
      ? (() => {
          const z = middle.z - box.minZ < box.maxZ - middle.z ? box.minZ : box.maxZ;
          return [{ ...enter, z }, { ...exit, z }];
        })()
      : (() => {
          const x = middle.x - box.minX < box.maxX - middle.x ? box.minX : box.maxX;
          return [{ ...enter, x }, { ...exit, x }];
        })();
    points.push(enter, ...corners, exit);
    start = exit;
  }
  points.push(to);
  return points.filter((p, i) => i === 0 || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y, p.z - points[i - 1].z) > 1e-6);
}

/** Primer equipo (desde `from`) que el tramo atraviesa de lado a lado, con sus puntos de entrada y salida de la caja ampliada. */
function firstCrossing(
  from: Size3,
  to: Size3,
  obstacles: readonly BypassObstacle[],
  margin: number,
  radius: number,
): { box: PlanBox; enter: Size3; exit: Size3 } | null {
  let best: { box: PlanBox; enter: Size3; exit: Size3; t: number } | null = null;
  for (const obstacle of obstacles) {
    // A otra altura (p. ej. un equipo elevado) la tubería pasa por debajo o por encima
    if (from.y + radius <= obstacle.bottom || from.y - radius >= obstacle.top) continue;
    // Solo si el tubo toca el modelo: la holgura decide por dónde rodearlo, no si hace falta
    const inner = clip(from, to, expand(obstacle.box, radius));
    if (!inner || inner[1] - inner[0] < MIN_INSIDE / Math.max(planLength(from, to), 1e-9)) continue;
    const box = expand(obstacle.box, margin);
    const outer = clip(from, to, box);
    // Empieza o termina junto al equipo: no se rodea (no hay de dónde salir ni a dónde volver)
    if (!outer || outer[0] <= 0 || outer[1] >= 1) continue;
    if (best && outer[0] >= best.t) continue;
    best = { box, enter: at(from, to, outer[0]), exit: at(from, to, outer[1]), t: outer[0] };
  }
  return best;
}

/** Parámetros [t0, t1] del tramo dentro de la caja en planta (Liang–Barsky); null si no la toca. */
function clip(from: Size3, to: Size3, box: PlanBox): [number, number] | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [
    [-dx, from.x - box.minX],
    [dx, box.maxX - from.x],
    [-dz, from.z - box.minZ],
    [dz, box.maxZ - from.z],
  ] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q <= 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 >= t1) return null;
  }
  return [t0, t1];
}

function expand(box: PlanBox, margin: number): PlanBox {
  return { minX: box.minX - margin, maxX: box.maxX + margin, minZ: box.minZ - margin, maxZ: box.maxZ + margin };
}

function at(from: Size3, to: Size3, t: number): Size3 {
  return { x: from.x + (to.x - from.x) * t, y: from.y, z: from.z + (to.z - from.z) * t };
}

function planLength(from: Size3, to: Size3): number {
  return Math.hypot(to.x - from.x, to.z - from.z);
}
