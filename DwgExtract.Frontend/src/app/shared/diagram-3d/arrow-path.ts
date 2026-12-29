import { DiagramPoint, DiagramSegment2D } from './diagram-svg.models';

/**
 * Convierte el trazado de una flecha exportada en los puntos de la línea, conservando su forma y sin
 * multiplicar los puntos en cada guardado/importación (antes cada curva Q se dividía en 20 puntos, y al
 * volver a guardar cada punto se exportaba como otra Q: la línea crecía x20 en cada ciclo hasta congelar el navegador).
 * - Solo curvas Q: maxGraph dibuja una línea curva con puntos [inicio, p1…pN, fin] como
 *   `M inicio Q p1 medio(p1,p2) … Q pN fin`, así que los puntos de control de las Q son exactamente sus puntos.
 * - Rectas con esquinas redondeadas (L + Q): los puntos de control de las Q son las esquinas; dibujándola
 *   redondeada por esas esquinas se obtiene el mismo trazado.
 * - Solo rectas (L): sus vértices, sin redondear.
 * En todos los casos se descartan los puntos que no aportan forma (p. ej. los de un tramo recto).
 */
export function parseImportedPath(d: string): { points: DiagramPoint[]; curved: boolean; rounded: boolean } {
  const normalizedPath = d.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const pathCommands = normalizedPath.match(/[MLQ]\s*[^MLQ]*/g) || [];
  const vertices: DiagramPoint[] = [];
  const controls: DiagramPoint[] = [];
  let hasLine = false;

  for (const cmdString of pathCommands) {
    const cmd = cmdString[0];
    const args = cmdString.substring(1).trim().split(/\s+/).map(parseFloat);
    for (let i = 0; i + 1 < args.length; i += 2) {
      const p = { x: args[i], y: args[i + 1] };
      if (Number.isNaN(p.x) || Number.isNaN(p.y)) continue;
      if (cmd === 'L') hasLine = true;
      // En Q los argumentos van de a pares: (control, fin), (control, fin)...
      if (cmd === 'Q' && (i / 2) % 2 === 0) controls.push(p);
      vertices.push(p);
    }
  }

  if (vertices.length < 2) return { points: vertices, curved: false, rounded: false };
  const tolerance = 0.25;
  if (controls.length > 0 && !hasLine) {
    const points = [vertices[0], ...controls, vertices[vertices.length - 1]];
    return { points: simplifyPolyline(points, tolerance), curved: true, rounded: false };
  }
  return { points: simplifyPolyline(vertices, tolerance), curved: false, rounded: controls.length > 0 };
}

/**
 * Tramos exactos de una flecha (rectas y curvas cuadráticas), sin simplificar: la vista 3D necesita la curva tal
 * como se dibujó. maxGraph solo exporta M, L y Q absolutos; cualquier otro comando se convierte en una recta hasta su
 * último punto y se informa en `unsupported`.
 */
export function parseArrowSegments(d: string): { segments: DiagramSegment2D[]; unsupported: string[] } {
  // La e/E no es comando: puede ser el exponente de un número (1e-5)
  const commands = d.trim().match(/[A-DF-Za-df-z][^A-DF-Za-df-z]*/g) ?? [];
  const segments: DiagramSegment2D[] = [];
  const unsupported: string[] = [];
  let current: DiagramPoint | null = null;

  for (const command of commands) {
    const type = command[0];
    const numbers = (command.slice(1).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    const points: DiagramPoint[] = [];
    for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i], y: numbers[i + 1] });

    if (type === 'M') {
      // Un M con varios pares sigue con rectas implícitas
      current = points[0] ?? current;
      points.slice(1).forEach((to) => {
        segments.push({ type: 'line', from: current!, to });
        current = to;
      });
    } else if (type === 'L' && current) {
      points.forEach((to) => {
        segments.push({ type: 'line', from: current!, to });
        current = to;
      });
    } else if (type === 'Q' && current) {
      for (let i = 0; i + 1 < points.length; i += 2) {
        segments.push({ type: 'quad', from: current, control: points[i], to: points[i + 1] });
        current = points[i + 1];
      }
    } else if (type !== 'Z' && type !== 'z') {
      unsupported.push(type);
      const to = points[points.length - 1];
      if (current && to) {
        segments.push({ type: 'line', from: current, to });
        current = to;
      }
    }
  }

  return { segments: segments.filter((s) => s.from.x !== s.to.x || s.from.y !== s.to.y), unsupported };
}

/**
 * maxGraph exporta la línea de una flecha acortada hasta la base de su cabeza y dibuja la cabeza como un path
 * cerrado aparte, justo después (`M punta L ... Z`). Si se toma el final de la línea como destino, la cabeza se
 * dibuja otra vez por delante del trazado: la flecha se alarga, el último punto de control queda pasado del
 * destino y la cabeza se voltea. La punta real es el primer punto de esa cabeza.
 */
export function findArrowTip(line: Element): DiagramPoint | null {
  const head = line.nextElementSibling;
  if (head?.tagName.toLowerCase() !== 'path') return null;
  const d = head.getAttribute('d')?.trim() ?? '';
  if (!d.endsWith('Z') || head.getAttribute('fill') === 'none') return null;
  const match = d.match(/^M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/);
  if (!match) return null;
  return { x: parseFloat(match[1]), y: parseFloat(match[2]) };
}

/**
 * Lleva el final de la línea al destino que reproduce la flecha original y descarta los puntos que quedan
 * pegados a la punta o la sobrepasan. maxGraph dibuja la punta de la cabeza `classic` 1.12 × el grosor antes
 * del destino; si el destino se pusiera en la punta, la flecha se acortaría ese tramo en cada importación.
 */
export function applyArrowTip(points: DiagramPoint[], tip: DiagramPoint | null | undefined, strokeWidth: number): DiagramPoint[] {
  if (!tip || points.length < 2) return points;
  const result = [...points.slice(0, -1), tip];
  const minGap = 1.5;
  while (result.length > 2) {
    const prev = result[result.length - 3];
    const last = result[result.length - 2];
    const overshoots = (tip.x - last.x) * (last.x - prev.x) + (tip.y - last.y) * (last.y - prev.y) < 0;
    if (!overshoots && Math.hypot(tip.x - last.x, tip.y - last.y) >= minGap) break;
    result.splice(result.length - 2, 1);
  }

  const before = result[result.length - 2];
  const length = Math.hypot(tip.x - before.x, tip.y - before.y);
  if (length === 0) return result;
  const offset = 1.12 * strokeWidth;
  result[result.length - 1] = { x: tip.x + ((tip.x - before.x) / length) * offset, y: tip.y + ((tip.y - before.y) / length) * offset };
  return result;
}

/** Ramer–Douglas–Peucker: quita los puntos que se desvían menos de `tolerance` px de la línea simplificada. */
export function simplifyPolyline(points: DiagramPoint[], tolerance: number): DiagramPoint[] {
  if (points.length < 3) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  let maxDistance = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = distanceToSegment(points[i], first, last);
    if (distance > maxDistance) {
      maxDistance = distance;
      index = i;
    }
  }
  if (maxDistance <= tolerance) return [first, last];
  const left = simplifyPolyline(points.slice(0, index + 1), tolerance);
  const right = simplifyPolyline(points.slice(index), tolerance);
  return [...left.slice(0, -1), ...right];
}

export function distanceToSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
