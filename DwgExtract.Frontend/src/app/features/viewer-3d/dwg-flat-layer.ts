import { BufferGeometry, Color, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments } from 'three';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { AdaptedScene } from './dwg-scene-adapter';

/** Altura (m) del trazo plano sobre el suelo: por encima de la grava y por debajo de las losas. */
const FLAT_HEIGHT = 0.03;
const CIRCLE_SEGMENTS = 24;

/**
 * Trazo plano sobre el suelo: siluetas 2D de los componentes sin figura (o con "Silueta 2D") y líneas sueltas con rol
 * "línea". Es solo referencia visual: la selección de la escena trabaja sobre la capa de equipos.
 */
export function buildFlatLayer(adapted: AdaptedScene, pxToMeters: number): Group {
  const group = new Group();
  group.name = 'dwg-flat';
  const toWorld = (p: DiagramPoint): [number, number, number] => [p.x * pxToMeters, FLAT_HEIGHT, p.y * pxToMeters];

  for (const component of adapted.outlines) {
    const positions: number[] = [];
    for (const [x1, y1, x2, y2] of component.outline.segments) {
      positions.push(...toWorld(adapted.toPx([x1, y1])), ...toWorld(adapted.toPx([x2, y2])));
    }
    for (const [cx, cy, r] of component.outline.circles) {
      for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const a = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
        const b = (2 * Math.PI * (i + 1)) / CIRCLE_SEGMENTS;
        positions.push(...toWorld(adapted.toPx([cx + r * Math.cos(a), cy + r * Math.sin(a)])));
        positions.push(...toWorld(adapted.toPx([cx + r * Math.cos(b), cy + r * Math.sin(b)])));
      }
    }
    if (positions.length === 0) continue;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const segments = new LineSegments(geometry, new LineBasicMaterial({ color: readable(component.color) }));
    segments.name = `outline:${component.id}`;
    group.add(segments);
  }

  // Todas las líneas sueltas en una sola malla, con color por vértice
  const positions: number[] = [];
  const colors: number[] = [];
  for (const line of adapted.flatLines) {
    const color = new Color(readable(line.color));
    const pts = line.points.map((p) => toWorld(adapted.toPx(p)));
    const closing = line.closed && pts.length > 2 ? [[pts[pts.length - 1], pts[0]]] : [];
    for (const [a, b] of [...pts.slice(1).map((p, i) => [pts[i], p]), ...closing]) {
      positions.push(...a, ...b);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }
  }
  if (positions.length > 0) {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    group.add(new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true })));
  }
  return group;
}

/** En CAD el color 7 es blanco sobre fondo negro; sobre la grava clara se dibuja gris oscuro. */
function readable(hex: string): string {
  const c = new Color(hex);
  return c.r + c.g + c.b > 2.4 ? '#3b4452' : hex;
}
