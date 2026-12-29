import { DiagramPoint, DiagramSegment2D } from '../../../shared/diagram-3d/diagram-svg.models';
import type { Size3 } from './diagram-3d-layout';

/** Tramo de tubería en metros (y = altura): recta o curva cuadrática. */
export type PipeSegment3 = { type: 'line'; from: Size3; to: Size3 } | { type: 'quad'; from: Size3; control: Size3; to: Size3 };

/** Esquinas con un giro menor a este (radianes) se dejan como están. */
const MIN_CORNER_ANGLE = 0.02;

/** Recorrido del diagrama (px) en metros a una altura fija: x del SVG → x, y del SVG → z. */
export function toPath3(segments: DiagramSegment2D[], pxToMeters: number, height: number): PipeSegment3[] {
  const at = (p: DiagramPoint): Size3 => ({ x: p.x * pxToMeters, y: height, z: p.y * pxToMeters });
  return segments.map((s) => (s.type === 'quad' ? { type: 'quad', from: at(s.from), control: at(s.control), to: at(s.to) } : { type: 'line', from: at(s.from), to: at(s.to) }));
}

/**
 * Reemplaza cada esquina entre dos rectas (también las verticales) por un codo: una curva cuadrática con control en la
 * esquina, porque un tubo no puede doblar en punta. El radio se limita a la mitad de los tramos vecinos.
 */
export function filletPath(path: PipeSegment3[], bendRadius: number): PipeSegment3[] {
  const result: PipeSegment3[] = [];
  path.forEach((segment, index) => {
    const previous = result[result.length - 1];
    if (index === 0 || segment.type !== 'line' || previous?.type !== 'line') {
      result.push({ ...segment });
      return;
    }
    const corner = previous.to;
    const inDir = normalize(sub(corner, previous.from));
    const outDir = normalize(sub(segment.to, corner));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot(inDir, outDir))));
    if (angle < MIN_CORNER_ANGLE) {
      result.push({ ...segment });
      return;
    }
    const radius = Math.min(bendRadius, distance3(previous.from, corner) / 2, distance3(corner, segment.to) / 2);
    const bendStart = add(corner, scale(inDir, -radius));
    const bendEnd = add(corner, scale(outDir, radius));
    previous.to = bendStart;
    result.push({ type: 'quad', from: bendStart, control: corner, to: bendEnd });
    result.push({ type: 'line', from: bendEnd, to: segment.to });
  });
  return result.filter((s) => distance3(s.from, s.to) > 1e-6);
}

export function reversePath(path: PipeSegment3[]): PipeSegment3[] {
  return [...path].reverse().map((s) => (s.type === 'quad' ? { type: 'quad', from: s.to, control: s.control, to: s.from } : { type: 'line', from: s.to, to: s.from }));
}

export function pointOn(segment: PipeSegment3, t: number): Size3 {
  if (segment.type === 'line') return lerp(segment.from, segment.to, t);
  const u = 1 - t;
  return add(add(scale(segment.from, u * u), scale(segment.control, 2 * u * t)), scale(segment.to, t * t));
}

/** Parte inicial del tramo hasta t (para una curva, subdivisión de De Casteljau: conserva su forma). */
export function segmentUntil(segment: PipeSegment3, t: number): PipeSegment3 {
  const end = pointOn(segment, t);
  return segment.type === 'line' ? { type: 'line', from: segment.from, to: end } : { type: 'quad', from: segment.from, control: lerp(segment.from, segment.control, t), to: end };
}

/** Une los puntos con rectas (descarta los repetidos). */
export function polyline(points: Size3[]): PipeSegment3[] {
  const segments: PipeSegment3[] = [];
  for (let i = 1; i < points.length; i++) {
    if (distance3(points[i - 1], points[i]) > 1e-6) segments.push({ type: 'line', from: points[i - 1], to: points[i] });
  }
  return segments;
}

export function add(a: Size3, b: Size3): Size3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Size3, b: Size3): Size3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a: Size3, k: number): Size3 {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function dot(a: Size3, b: Size3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function normalize(a: Size3): Size3 {
  const length = Math.hypot(a.x, a.y, a.z);
  return length > 0 ? scale(a, 1 / length) : { x: 0, y: 0, z: 0 };
}

export function lerp(a: Size3, b: Size3, t: number): Size3 {
  return add(a, scale(sub(b, a), t));
}

export function distance3(a: Size3, b: Size3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
