import { DiagramPoint } from './diagram-svg.models';

/** Matriz afín 2D del SVG: [a, b, c, d, e, f] ⇒ x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type SvgMatrix = [number, number, number, number, number, number];

export const IDENTITY_MATRIX: SvgMatrix = [1, 0, 0, 1, 0, 0];

/** m1 · m2: aplica primero m2 y luego m1. */
export function multiplyMatrix(m1: SvgMatrix, m2: SvgMatrix): SvgMatrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

export function applyMatrix(m: SvgMatrix, p: DiagramPoint): DiagramPoint {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Interpreta el atributo transform (translate, scale, rotate, skewX, skewY, matrix; varios encadenados). */
export function parseTransform(transform: string | null): SvgMatrix {
  if (!transform) return IDENTITY_MATRIX;
  let result = IDENTITY_MATRIX;
  for (const match of transform.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const values = (match[2].match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    result = multiplyMatrix(result, transformToMatrix(match[1], values));
  }
  return result;
}

function transformToMatrix(name: string, v: number[]): SvgMatrix {
  switch (name) {
    case 'translate':
      return [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    case 'scale':
      return [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    case 'rotate': {
      const angle = ((v[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rotation: SvgMatrix = [cos, sin, -sin, cos, 0, 0];
      if (v.length < 3) return rotation;
      // rotate(a, cx, cy): girar alrededor de (cx, cy)
      return multiplyMatrix(multiplyMatrix([1, 0, 0, 1, v[1], v[2]], rotation), [1, 0, 0, 1, -v[1], -v[2]]);
    }
    case 'skewX':
      return [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    case 'skewY':
      return [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    case 'matrix':
      return v.length === 6 ? (v as SvgMatrix) : IDENTITY_MATRIX;
    default:
      return IDENTITY_MATRIX;
  }
}

/** Transformación acumulada de un elemento: la de cada grupo que lo contiene (hasta la raíz) y la suya propia. */
export function elementMatrix(element: Element): SvgMatrix {
  const chain: Element[] = [];
  for (let node: Element | null = element; node && node.tagName.toLowerCase() !== 'svg'; node = node.parentElement) {
    chain.unshift(node);
  }
  return chain.reduce((matrix, node) => multiplyMatrix(matrix, parseTransform(node.getAttribute('transform'))), IDENTITY_MATRIX);
}
