import { DiagramPoint, DiagramRect } from '../../shared/diagram-3d/diagram-svg.models';

/** Tubería como polilínea en px del motor, antes de convertirla en flecha. */
export interface PipePolyline {
  id: string;
  points: DiagramPoint[];
  color: string;
}

/** Caja en px de un componente del dibujo. */
export interface ComponentBox {
  id: string;
  rect: DiagramRect;
}

type End = 'start' | 'end';

/** Dos extremos enfrentados cuentan como colineales si sus direcciones forman ~180° (cos < −0.98). */
const OPPOSITE_COS = -0.98;
/** Al cruzar un componente sin volumen, el tubo sale 1 px de su caja para tocar lo que haya detrás. */
const EXIT_OVERSHOOT_PX = 1;
const MIN_PIECE_PX = 0.5;
/** Un hueco menor que esto ya es contacto: prolongar solo agregaría un tramo degenerado. */
const GAP_EPS_PX = 1e-3;
/** Coseno del ángulo máximo (60°) entre la dirección del tubo y lo que tiene delante para cerrar un hueco. */
const MIN_AHEAD_COS = 0.5;
const EPS = 1e-9;

/** Distancia (px) a la que una línea está dibujada encima de otra. */
const OVERLAP_PX = 0.5;

/**
 * Quita las líneas dibujadas encima de otra: una copia exacta (queda la primera) o un trazo contenido en otra línea más
 * larga. Dos líneas superpuestas no son dos tuberías: sus extremos se unirían entre sí en un lazo en vez de empalmar con
 * lo que tienen delante. Solo entre líneas del mismo color: un trazo de otra línea (otra capa) dibujado sobre esta es
 * parte de aquella, no una copia. `coveredBy` dice qué línea quedó en lugar de cada una quitada.
 */
export function withoutOverlappedPipes(pipes: PipePolyline[], tolerance = OVERLAP_PX): { pipes: PipePolyline[]; coveredBy: Map<string, string> } {
  const bounds = pipes.map((pipe) => boundsOf(pipe.points));
  const dropped = new Map<number, number>(); // índice quitado → índice de la que la cubre
  for (let i = 0; i < pipes.length; i++) {
    if (pipes[i].points.length < 2 || pathLength(pipes[i].points) <= tolerance) continue;
    for (let j = 0; j < pipes.length; j++) {
      if (i === j || dropped.has(j) || pipes[j].points.length < 2 || pipes[j].color !== pipes[i].color) continue;
      const [a, b] = [bounds[i], bounds[j]];
      if (a.minX < b.minX - tolerance || a.maxX > b.maxX + tolerance || a.minY < b.minY - tolerance || a.maxY > b.maxY + tolerance) continue;
      if (!covers(pipes[j], pipes[i], tolerance)) continue;
      // Copias exactas: se conserva la primera
      if (j > i && covers(pipes[i], pipes[j], tolerance)) continue;
      dropped.set(i, j);
      break;
    }
  }
  const keeper = (index: number): number => {
    let current = index;
    while (dropped.has(current)) current = dropped.get(current)!;
    return current;
  };
  return {
    pipes: withoutEndOverlaps(dropped.size === 0 ? pipes : pipes.filter((_, i) => !dropped.has(i)), tolerance),
    coveredBy: new Map([...dropped.keys()].map((i) => [pipes[i].id, pipes[keeper(i)].id])),
  };
}

/**
 * Dos líneas cuyos extremos se montan una sobre la otra (p. ej. la salida amarilla de un pozo y la línea roja que sigue,
 * dibujada desde un poco antes de donde termina la amarilla) son una misma tubería que continúa, de cualquier color: sin
 * un equipo de por medio el fluido no cambia. El tramo montado dejaría dos tuberías paralelas entre dos tes falsas; se
 * recorta la más larga hasta el extremo de la otra y quedan unidas extremo con extremo.
 */
function withoutEndOverlaps(pipes: PipePolyline[], tolerance: number): PipePolyline[] {
  // Sin vértices repetidos: el último tramo de cada línea debe tener largo
  const result = pipes.map((pipe) => ({ ...pipe, points: dedupe(pipe.points) }));
  const bounds = pipes.map((pipe) => boundsOf(pipe.points));
  const tip = (pipe: PipePolyline, end: End): [DiagramPoint, DiagramPoint] =>
    end === 'start' ? [pipe.points[0], pipe.points[1]] : [pipe.points[pipe.points.length - 1], pipe.points[pipe.points.length - 2]];
  for (let i = 0; i < result.length; i++) {
    for (let j = i + 1; j < result.length; j++) {
      const [a, b] = [bounds[i], bounds[j]];
      if (a.minX > b.maxX + tolerance || b.minX > a.maxX + tolerance || a.minY > b.maxY + tolerance || b.minY > a.maxY + tolerance) continue;
      for (const endA of ['start', 'end'] as const) {
        for (const endB of ['start', 'end'] as const) {
          const [pipeA, pipeB] = [result[i], result[j]];
          if (pipeA.points.length < 2 || pipeB.points.length < 2) continue;
          const [pa, na] = tip(pipeA, endA);
          const [pb, nb] = tip(pipeB, endB);
          const [da, db] = [sub(na, pa), sub(nb, pb)];
          const [la, lb] = [Math.hypot(da.x, da.y), Math.hypot(db.x, db.y)];
          // Enfrentadas sobre la misma recta, con el extremo de cada una dentro del último tramo de la otra
          if (la <= tolerance || lb <= tolerance || dot(da, db) / (la * lb) > OPPOSITE_COS) continue;
          if (distance(pa, pb) <= tolerance) continue; // ya se tocan extremo con extremo
          if (distance(pb, closestOnSegment(pb, pa, na)) > tolerance || distance(pa, closestOnSegment(pa, pb, nb)) > tolerance) continue;
          // Se recorta la más larga: su extremo pasa a ser el de la otra
          const trimA = pathLength(pipeA.points) >= pathLength(pipeB.points);
          const [index, pipe, end, to] = trimA ? ([i, pipeA, endA, pb] as const) : ([j, pipeB, endB, pa] as const);
          const points = [...pipe.points];
          points[end === 'start' ? 0 : points.length - 1] = to;
          result[index] = { ...pipe, points: dedupe(points) };
          bounds[index] = boundsOf(result[index].points);
        }
      }
    }
  }
  return result;
}

/** Todos los vértices de `inner` y los puntos medios de sus tramos caen sobre `outer`. */
function covers(outer: PipePolyline, inner: PipePolyline, tolerance: number): boolean {
  const onOuter = (point: DiagramPoint) => {
    for (let i = 1; i < outer.points.length; i++) if (distance(point, closestOnSegment(point, outer.points[i - 1], outer.points[i])) <= tolerance) return true;
    return false;
  };
  return inner.points.every((point, i) => onOuter(point) && (i === 0 || onOuter(lerp(inner.points[i - 1], point, 0.5))));
}

function boundsOf(points: DiagramPoint[]): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * Un extremo suelto que queda a menos de `maxGap` de otra tubería se prolonga hasta ella. Si la distancia es mayor que
 * `margin`, la otra tubería debe estar delante (a menos de 60°): una línea paralela cercana no es una conexión. Los
 * extremos que llegan a un componente no se tocan: de esos se encargan las boquillas y el cruce de componentes.
 */
export function closeSmallGaps(pipes: PipePolyline[], boxes: ComponentBox[], margin: number, maxGap: number): PipePolyline[] {
  const result = pipes.map((p) => ({ ...p, points: [...p.points] }));
  for (const pipe of result) {
    if (pipe.points.length < 2) continue;
    for (const end of ['start', 'end'] as const) {
      const point = endPoint(pipe, end);
      if (smallestContaining(point, boxes, margin)) continue;
      const target = nearestOnOtherPipes(point, pipe, result, maxGap);
      if (!target || target.distance <= GAP_EPS_PX) continue;
      const dir = endDirection(pipe, end);
      const ahead = dir !== null && dot(sub(target.point, point), dir) >= target.distance * MIN_AHEAD_COS;
      if (target.distance <= margin || ahead) extend(pipe, end, [target.point]);
    }
  }
  return result.map((p) => ({ ...p, points: simplify(dedupe(p.points)) }));
}

/**
 * Un extremo libre que queda a menos de `margin` del borde de un equipo con figura (sin tocarlo) se prolonga hasta el
 * punto más cercano de ese borde: en un plano de líneas sueltas el último trazo hasta el símbolo (p. ej. la unión de la
 * tubería con la cola de un pozo) suele quedar como parte del dibujo del bloque. Un extremo que ya toca otra tubería es
 * una unión y no se mueve; si hay varios equipos cerca, va al más cercano.
 */
export function reachSolids(pipes: PipePolyline[], solids: ComponentBox[], margin: number): PipePolyline[] {
  if (solids.length === 0) return pipes;
  return pipes.map((pipe) => {
    if (pipe.points.length < 2) return pipe;
    const result = { ...pipe, points: [...pipe.points] };
    for (const end of ['start', 'end'] as const) {
      const point = endPoint(result, end);
      let best: { point: DiagramPoint; distance: number } | null = null;
      for (const solid of solids) {
        if (!insideRect(point, solid.rect, margin)) continue;
        const closest = closestInRect(point, solid.rect);
        const d = distance(point, closest);
        if (d <= GAP_EPS_PX) {
          best = null;
          break; // ya lo toca
        }
        if (!best || d < best.distance) best = { point: closest, distance: d };
      }
      if (!best || touchesOtherPipe(point, pipe, pipes)) continue;
      extend(result, end, [best.point]);
    }
    return result.points.length === pipe.points.length ? pipe : { ...result, points: simplify(dedupe(result.points)) };
  });
}

function closestInRect(p: DiagramPoint, rect: DiagramRect): DiagramPoint {
  return { x: Math.min(Math.max(p.x, rect.x), rect.x + rect.width), y: Math.min(Math.max(p.y, rect.y), rect.y + rect.height) };
}

/** Distancia (px) a la que un extremo ya está unido a otra tubería. */
const JOINED_PX = 0.5;

function touchesOtherPipe(point: DiagramPoint, pipe: PipePolyline, pipes: PipePolyline[]): boolean {
  return nearestOnOtherPipes(point, pipe, pipes, JOINED_PX) !== null;
}

function nearestOnOtherPipes(point: DiagramPoint, pipe: PipePolyline, pipes: PipePolyline[], maxDistance: number): { point: DiagramPoint; distance: number } | null {
  let best: { point: DiagramPoint; distance: number } | null = null;
  for (const other of pipes) {
    if (other === pipe) continue;
    for (let i = 1; i < other.points.length; i++) {
      const closest = closestOnSegment(point, other.points[i - 1], other.points[i]);
      const d = distance(point, closest);
      if (d <= maxDistance && (!best || d < best.distance)) best = { point: closest, distance: d };
    }
  }
  return best;
}

/** Distancia por el rayo hasta el primer tramo de otra tubería que corta (no paralelo), hasta `maxDistance`; null si no hay. */
function firstHitOnOtherPipes(origin: DiagramPoint, dir: DiagramPoint, pipe: PipePolyline, pipes: PipePolyline[], maxDistance: number): number | null {
  let best: number | null = null;
  for (const other of pipes) {
    if (other === pipe) continue;
    for (let i = 1; i < other.points.length; i++) {
      const a = other.points[i - 1];
      const ab = sub(other.points[i], a);
      const denom = cross(dir, ab);
      if (Math.abs(denom) < EPS) continue;
      const t = cross(sub(a, origin), ab) / denom;
      const s = cross(sub(a, origin), dir) / denom;
      if (t > GAP_EPS_PX && t <= maxDistance && s >= 0 && s <= 1 && (best === null || t < best)) best = t;
    }
  }
  return best;
}

function closestOnSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): DiagramPoint {
  const ab = sub(b, a);
  const length2 = dot(ab, ab);
  return length2 > EPS ? lerp(a, b, Math.min(1, Math.max(0, dot(sub(p, a), ab) / length2))) : a;
}

/**
 * Componentes sin volumen en 3D (omitidos, silueta 2D, sin figura): no cortan la tubería. Cada extremo que termina en
 * uno se prolonga a través de él:
 * - si llegan dos o más extremos, todos van a un punto común M (continuación con dos, te con tres o más; la red de
 *   tuberías del motor los une sola);
 * - si llega uno solo, el tubo sigue en su dirección hasta salir de la caja y toca lo que haya detrás (un equipo, otra
 *   tubería) o queda como extremo libre.
 * Se repite para cadenas de componentes vacíos (p. ej. un reductor seguido de una brida).
 *
 * @param solids componentes con figura 3D: cuentan para decidir a qué componente llega un extremo, pero no se cruzan.
 * @param margin distancia (px) a la que un extremo todavía "toca" la caja de un componente.
 * @param maxReach largo máximo (px) del tramo que se agrega a un extremo. Si hace falta más, el componente es un equipo
 *   grande y no se atraviesa (sus tuberías terminan en su borde).
 */
export function bridgeThroughVoid(
  pipes: PipePolyline[],
  voids: ComponentBox[],
  solids: ComponentBox[],
  margin: number,
  maxReach = Infinity,
  maxPasses = 3,
): PipePolyline[] {
  const result = pipes.map((p) => ({ ...p, points: [...p.points] }));
  const voidIds = new Set(voids.map((v) => v.id));
  const boxes = [...voids, ...solids];
  const crossed = new Set<string>();

  for (let pass = 0; pass < maxPasses; pass++) {
    const touches = new Map<string, { pipe: PipePolyline; end: End; point: DiagramPoint; dir: DiagramPoint }[]>();
    for (const pipe of result) {
      if (pipe.points.length < 2) continue;
      for (const end of ['start', 'end'] as const) {
        const point = endPoint(pipe, end);
        const box = smallestContaining(point, boxes, margin);
        if (!box || !voidIds.has(box.id) || crossed.has(`${pipe.id}:${end}:${box.id}`)) continue;
        const dir = endDirection(pipe, end);
        if (!dir) continue;
        const list = touches.get(box.id) ?? [];
        list.push({ pipe, end, point, dir });
        touches.set(box.id, list);
      }
    }
    if (touches.size === 0) break;

    for (const [boxId, ends] of touches) {
      const box = voids.find((v) => v.id === boxId)!;
      ends.forEach((e) => crossed.add(`${e.pipe.id}:${e.end}:${boxId}`));
      if (ends.length === 1) {
        const [e] = ends;
        // Ya termina sobre otra tubería que pasa por el componente (p. ej. un punto de empalme dibujado sobre la te):
        // es una unión; prolongarla la haría cruzar esa tubería y quedar con el extremo libre
        if (touchesOtherPipe(e.point, e.pipe, result)) continue;
        const exit = rayExit(e.point, e.dir, box.rect);
        if (exit === null || exit > maxReach) continue;
        // Si dentro del componente tiene otra tubería delante, llega hasta ella (te) en vez de atravesarla
        const hit = firstHitOnOtherPipes(e.point, e.dir, e.pipe, result, exit);
        extend(e.pipe, e.end, [add(e.point, scale(e.dir, hit ?? exit + EXIT_OVERSHOOT_PX))]);
        continue;
      }
      const meeting = meetingPoint(ends, box.rect, margin);
      if (ends.some((e) => distance(e.point, meeting) > maxReach)) continue;
      for (const e of ends) {
        // En L: primero sigue la dirección del tubo hasta alinearse con M, luego va a M
        const along = dot(sub(meeting, e.point), e.dir);
        const corner = add(e.point, scale(e.dir, along));
        const path = along > MIN_PIECE_PX && distance(corner, meeting) > MIN_PIECE_PX ? [corner, meeting] : [meeting];
        extend(e.pipe, e.end, path);
      }
    }
  }
  return result.map((p) => ({ ...p, points: simplify(dedupe(p.points)) }));
}

/** Nodo del P&ID ya ubicado: el punto (px) sobre el eje de la tubería donde terminan las tuberías que llegan a él. */
export interface NodeAnchor {
  id: string;
  point: DiagramPoint;
}

/**
 * Los nodos separan tuberías: en ellos cambia la corriente, así que cada tramo entre nodos es una tubería distinta.
 * - La tubería que pasa por un nodo se parte en el punto del nodo (el centro llevado sobre su eje).
 * - La que termina dentro de la caja del nodo se prolonga hasta ese punto (en L si llega de costado).
 * Así todas las que tocan el nodo terminan en un mismo punto; la red de tuberías las deja separadas (ver `stops` en
 * buildPipeNetwork). Las piezas partidas llevan "#n" en su id, como en cutAtSolids.
 */
export function splitAtNodes(pipes: PipePolyline[], nodes: ComponentBox[], margin: number): { pipes: PipePolyline[]; anchors: NodeAnchor[] } {
  let current = pipes.map((p) => ({ ...p, points: [...p.points] }));
  const anchors: NodeAnchor[] = [];
  for (const node of nodes) {
    const center = { x: node.rect.x + node.rect.width / 2, y: node.rect.y + node.rect.height / 2 };
    const through = current
      .map((pipe) => ({ pipe, hit: passingPoint(pipe.points, center, node.rect, margin) }))
      .filter((t): t is { pipe: PipePolyline; hit: { index: number; point: DiagramPoint } } => t.hit !== null);
    const ending = current.flatMap((pipe) => {
      if (pipe.points.length < 2) return [];
      const ends = (['start', 'end'] as const).filter((end) => insideRect(endPoint(pipe, end), node.rect, margin));
      // Un tramo corto con los dos extremos en el nodo (p. ej. de una válvula pegada al nodo hasta su centro) llega al nodo
      // por el extremo más cercano a su centro; el otro sigue en lo que toca (la válvula)
      if (ends.length === 2) ends.splice(distance(endPoint(pipe, 'start'), center) <= distance(endPoint(pipe, 'end'), center) ? 1 : 0, 1);
      return ends.map((end) => ({ pipe, end }));
    });
    // El punto del nodo va sobre la tubería que pasa más cerca de su centro; sin ninguna, en el centro
    const main = through.sort((a, b) => distance(a.hit.point, center) - distance(b.hit.point, center))[0];
    const point = main ? main.hit.point : center;
    anchors.push({ id: node.id, point });

    for (const { pipe, end } of ending) {
      const dir = endDirection(pipe, end);
      const tip = endPoint(pipe, end);
      if (distance(tip, point) <= GAP_EPS_PX) continue;
      const along = dir ? dot(sub(point, tip), dir) : 0;
      const corner = dir ? add(tip, scale(dir, along)) : tip;
      extend(pipe, end, along > MIN_PIECE_PX && distance(corner, point) > MIN_PIECE_PX ? [corner, point] : [point]);
    }
    const cut = new Map(through.map((t) => [t.pipe, t.hit]));
    current = current.flatMap((pipe) => {
      const hit = cut.get(pipe);
      if (!hit) return [pipe];
      // Se parte en su punto más cercano al del nodo y cada lado llega hasta el punto del nodo
      const before = [...pipe.points.slice(0, hit.index + 1), hit.point, point];
      const after = [point, hit.point, ...pipe.points.slice(hit.index + 1)];
      return [before, after].map((points, i) => ({ ...pipe, id: `${pipe.id}#${i + 1}`, points: simplify(dedupe(points)) }));
    });
  }
  return { pipes: current.map((p) => ({ ...p, points: simplify(dedupe(p.points)) })), anchors };
}

/**
 * Punto donde la tubería pasa por la caja (el más cercano al centro, sobre su recorrido) si la atraviesa: ninguno de
 * sus extremos queda en la caja y su punto más cercano al centro cae dentro. `index` es el tramo de ese punto.
 */
function passingPoint(points: DiagramPoint[], center: DiagramPoint, rect: DiagramRect, margin: number): { index: number; point: DiagramPoint } | null {
  if (points.length < 2) return null;
  if (insideRect(points[0], rect, margin) || insideRect(points[points.length - 1], rect, margin)) return null;
  let best: { index: number; point: DiagramPoint; distance: number } | null = null;
  for (let i = 1; i < points.length; i++) {
    const point = closestOnSegment(center, points[i - 1], points[i]);
    const d = distance(point, center);
    if (!best || d < best.distance) best = { index: i - 1, point, distance: d };
  }
  return best && insideRect(best.point, rect, margin) ? { index: best.index, point: best.point } : null;
}

/** Boquilla dibujada sobre un equipo con figura 3D: su caja, dónde toca el borde del equipo y hacia dónde sale (px). */
export interface NozzleBox {
  id: string;
  ownerId: string;
  rect: DiagramRect;
  /** Punto del borde del equipo donde va la boquilla. */
  attach: DiagramPoint;
  /** Dirección unitaria hacia afuera del equipo (px, Y hacia abajo). */
  direction: DiagramPoint;
}

/**
 * Cada extremo de tubería que termina en una boquilla dibujada se lleva hasta el borde del equipo, entrando de frente
 * por el eje de la boquilla (en L si llega de costado). Así el extremo queda en `attach` y el visor sabe qué boquilla
 * atiende; varias tuberías en la misma boquilla comparten el último tramo, como un colector.
 */
export function attachToNozzles(pipes: PipePolyline[], nozzles: NozzleBox[], margin: number): PipePolyline[] {
  if (nozzles.length === 0) return pipes;
  const boxes = nozzles.map((n) => ({ id: n.id, rect: n.rect }));
  const byId = new Map(nozzles.map((n) => [n.id, n]));
  return pipes.map((pipe) => {
    if (pipe.points.length < 2) return pipe;
    const result = { ...pipe, points: [...pipe.points] };
    for (const end of ['start', 'end'] as const) {
      const point = endPoint(result, end);
      const box = smallestContaining(point, boxes, margin);
      if (!box) continue;
      const nozzle = byId.get(box.id)!;
      const along = dot(sub(point, nozzle.attach), nozzle.direction);
      const front = add(nozzle.attach, scale(nozzle.direction, along));
      const path = along > MIN_PIECE_PX && distance(front, point) > MIN_PIECE_PX ? [front, nozzle.attach] : [nozzle.attach];
      extend(result, end, path);
    }
    return { ...result, points: simplify(dedupe(result.points)) };
  });
}

export interface CutOptions {
  /**
   * Partir las tuberías que entran a la caja y vuelven a salir. En los planos de Plant la tubería inteligente pasa de
   * corrido por sus válvulas en línea, así que hay que partirla. En un plano de líneas sueltas el dibujante interrumpe la
   * línea en cada componente en línea: una línea que cruza la caja sin terminar en ella solo pasa junto al equipo (p. ej.
   * rozando el círculo de un pozo) y no se conecta a él. Por defecto, se parten.
   */
  cutPassing?: boolean;
}

/**
 * Componentes con figura 3D: si una tubería entra a su caja y vuelve a salir (pasa a través, como por una válvula en
 * línea), se parte en los bordes para que cada lado se conecte al equipo (a su boquilla o a su superficie), salvo con
 * `cutPassing: false`. Las tuberías que terminan dentro de la caja no se cortan: el ruteo del motor ya las lleva hasta
 * el equipo. Las que quedan enteras dentro de la caja se descartan: el modelo las tapa.
 */
export function cutAtSolids(pipes: PipePolyline[], solids: ComponentBox[], options: CutOptions = {}): PipePolyline[] {
  const cutPassing = options.cutPassing ?? true;
  let current = pipes;
  for (const solid of solids) {
    current = current.flatMap((pipe) => {
      const pieces = cutPolyline(pipe.points, solid.rect);
      // Pasa de largo: queda entera (no se conecta al equipo)
      if (!cutPassing && pieces.length > 1) return [pipe];
      if (pieces.length === 1 && pieces[0] === pipe.points) return [pipe];
      if (pieces.length === 1) return [{ ...pipe, points: pieces[0] }];
      return pieces.map((points, i) => ({ ...pipe, id: `${pipe.id}#${i + 1}`, points }));
    });
  }
  return current;
}

/** Partes de la polilínea fuera del rectángulo, cortando solo los tramos que lo atraviesan de lado a lado. */
export function cutPolyline(points: DiagramPoint[], rect: DiagramRect): DiagramPoint[][] {
  const last = points.length - 2;
  if (last < 0) return [points];

  // Intervalos dentro del rectángulo, unidos si continúan de un tramo al siguiente
  const inside: { i0: number; t0: number; i1: number; t1: number }[] = [];
  for (let i = 0; i <= last; i++) {
    const clip = clipSegment(points[i], points[i + 1], rect);
    if (!clip) continue;
    const prev = inside[inside.length - 1];
    if (prev && prev.i1 === i - 1 && prev.t1 >= 1 - EPS && clip[0] <= EPS) {
      prev.i1 = i;
      prev.t1 = clip[1];
    } else {
      inside.push({ i0: i, t0: clip[0], i1: i, t1: clip[1] });
    }
  }
  const at = (i: number, t: number) => lerp(points[i], points[i + 1], t);
  // Todo el tramo dentro del equipo: lo tapa el modelo y no es una conexión (p. ej. trazos dentro del símbolo)
  if (inside.length === 1 && inside[0].i0 === 0 && inside[0].t0 <= EPS && inside[0].i1 === last && inside[0].t1 >= 1 - EPS) return [];
  const crossings = inside.filter(
    (r) =>
      !(r.i0 === 0 && r.t0 <= EPS) && // empieza dentro: llega al equipo
      !(r.i1 === last && r.t1 >= 1 - EPS) && // termina dentro: llega al equipo
      distance(at(r.i0, r.t0), at(r.i1, r.t1)) > MIN_PIECE_PX,
  );
  if (crossings.length === 0) return [points];

  const pieces: DiagramPoint[][] = [];
  let piece: DiagramPoint[] = [points[0]];
  let next = 1;
  for (const r of crossings) {
    for (; next <= r.i0; next++) piece.push(points[next]);
    piece.push(at(r.i0, r.t0));
    pieces.push(piece);
    piece = [at(r.i1, r.t1)];
    next = r.i1 + 1;
  }
  for (; next < points.length; next++) piece.push(points[next]);
  pieces.push(piece);
  return pieces.map(dedupe).filter((p) => p.length >= 2 && pathLength(p) > MIN_PIECE_PX);
}

/** Parámetros [t0, t1] del segmento a→b dentro del rectángulo (Liang–Barsky); null si no lo toca. */
export function clipSegment(a: DiagramPoint, b: DiagramPoint, rect: DiagramRect): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.width - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.height - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < EPS) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/** Punto de encuentro de los extremos que llegan a un mismo componente sin volumen. */
function meetingPoint(ends: { point: DiagramPoint; dir: DiagramPoint }[], rect: DiagramRect, margin: number): DiagramPoint {
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  if (ends.length !== 2) return center;
  const [a, b] = ends;
  // Enfrentados sobre la misma línea (p. ej. un reductor): el punto medio
  if (dot(a.dir, b.dir) < OPPOSITE_COS) return lerp(a.point, b.point, 0.5);
  // En ángulo (un codo): el cruce de sus líneas, si cae en el componente
  const denom = cross(a.dir, b.dir);
  if (Math.abs(denom) > EPS) {
    const t = cross(sub(b.point, a.point), b.dir) / denom;
    const corner = add(a.point, scale(a.dir, t));
    if (insideRect(corner, rect, margin)) return corner;
  }
  return center;
}

function smallestContaining(point: DiagramPoint, boxes: ComponentBox[], margin: number): ComponentBox | null {
  let best: ComponentBox | null = null;
  for (const box of boxes) {
    if (!insideRect(point, box.rect, margin)) continue;
    if (!best || box.rect.width * box.rect.height < best.rect.width * best.rect.height) best = box;
  }
  return best;
}

/** Distancia por el rayo hasta salir del rectángulo; null si el rectángulo queda detrás. */
function rayExit(origin: DiagramPoint, dir: DiagramPoint, rect: DiagramRect): number | null {
  let tExit = Infinity;
  for (const [o, d, min, max] of [
    [origin.x, dir.x, rect.x, rect.x + rect.width],
    [origin.y, dir.y, rect.y, rect.y + rect.height],
  ] as const) {
    if (Math.abs(d) < EPS) continue;
    tExit = Math.min(tExit, ((d > 0 ? max : min) - o) / d);
  }
  return Number.isFinite(tExit) && tExit > 0 ? tExit : null;
}

function endPoint(pipe: PipePolyline, end: End): DiagramPoint {
  return end === 'start' ? pipe.points[0] : pipe.points[pipe.points.length - 1];
}

/** Dirección unitaria con la que el tubo avanza al llegar a ese extremo (hacia el componente). */
function endDirection(pipe: PipePolyline, end: End): DiagramPoint | null {
  const pts = end === 'end' ? pipe.points : [...pipe.points].reverse();
  const tip = pts[pts.length - 1];
  for (let i = pts.length - 2; i >= 0; i--) {
    const v = sub(tip, pts[i]);
    const length = Math.hypot(v.x, v.y);
    if (length > MIN_PIECE_PX) return scale(v, 1 / length);
  }
  return null;
}

function extend(pipe: PipePolyline, end: End, path: DiagramPoint[]): void {
  if (end === 'end') pipe.points.push(...path);
  else pipe.points.unshift(...[...path].reverse());
}

function insideRect(p: DiagramPoint, rect: DiagramRect, margin: number): boolean {
  return p.x >= rect.x - margin && p.x <= rect.x + rect.width + margin && p.y >= rect.y - margin && p.y <= rect.y + rect.height + margin;
}

function dedupe(points: DiagramPoint[]): DiagramPoint[] {
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > 1e-6);
}

/** Quita los vértices intermedios alineados que siguen en el mismo sentido (una prolongación recta no es un codo). */
function simplify(points: DiagramPoint[]): DiagramPoint[] {
  const out: DiagramPoint[] = [];
  for (const p of points) {
    if (out.length >= 2) {
      const a = sub(out[out.length - 1], out[out.length - 2]);
      const b = sub(p, out[out.length - 1]);
      if (Math.abs(cross(a, b)) <= 1e-6 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y) && dot(a, b) > 0) out.pop();
    }
    out.push(p);
  }
  return out;
}

function pathLength(points: DiagramPoint[]): number {
  return points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]), 0);
}

const add = (a: DiagramPoint, b: DiagramPoint): DiagramPoint => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: DiagramPoint, b: DiagramPoint): DiagramPoint => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (a: DiagramPoint, k: number): DiagramPoint => ({ x: a.x * k, y: a.y * k });
const dot = (a: DiagramPoint, b: DiagramPoint) => a.x * b.x + a.y * b.y;
const cross = (a: DiagramPoint, b: DiagramPoint) => a.x * b.y - a.y * b.x;
const distance = (a: DiagramPoint, b: DiagramPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: DiagramPoint, b: DiagramPoint, t: number): DiagramPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
