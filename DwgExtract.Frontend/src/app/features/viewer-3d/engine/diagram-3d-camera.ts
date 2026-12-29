import { DiagramRect } from '../../../shared/diagram-3d/diagram-svg.models';

/** Rectángulo del diagrama sobre el piso, en metros (x del SVG → x, y del SVG → z). */
export interface DiagramBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CameraFit {
  target: Vec3;
  position: Vec3;
  distance: number;
}

/** Radio mínimo del encuadre: evita acercarse de más cuando el diagrama es muy pequeño o está vacío. */
const MIN_FIT_RADIUS = 5;

/** Piso por defecto mientras no se conoce el tamaño del diagrama. */
export const DEFAULT_DIAGRAM_BOUNDS: DiagramBounds = { minX: 0, minZ: 0, maxX: 50, maxZ: 50 };

/**
 * Encuadre de la cámara para que el rectángulo completo quepa en pantalla: la cámara queda frente al diagrama
 * (lado +z, que es la parte de abajo del 2D), elevada `elevationDeg` y mirando a su centro.
 * El ancho se ajusta al ángulo de visión horizontal y la profundidad, vista inclinada (se acorta por el seno de la
 * elevación), al vertical; manda el que exija más distancia. Así un diagrama ancho llena la pantalla en vez de
 * encuadrarse como un círculo.
 */
export function computeCameraFit(bounds: DiagramBounds, fovDeg: number, aspect: number, elevationDeg = 37, margin = 1.1): CameraFit {
  const width = Math.max(bounds.maxX - bounds.minX, MIN_FIT_RADIUS * 2);
  const depth = Math.max(bounds.maxZ - bounds.minZ, MIN_FIT_RADIUS * 2);
  const elevation = (elevationDeg * Math.PI) / 180;

  const verticalFov = (fovDeg * Math.PI) / 180;
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * aspect);
  // La mitad cercana del diagrama se ve más grande que la lejana: se agrega la mitad de la profundidad a la distancia
  const distanceForWidth = width / 2 / Math.tan(horizontalFov / 2) + (depth / 2) * Math.cos(elevation);
  const distanceForDepth = (depth / 2) * Math.sin(elevation) / Math.tan(verticalFov / 2) + (depth / 2) * Math.cos(elevation);
  const distance = Math.max(distanceForWidth, distanceForDepth) * margin;

  const target = { x: (bounds.minX + bounds.maxX) / 2, y: 0, z: (bounds.minZ + bounds.maxZ) / 2 };
  const position = {
    x: target.x,
    y: target.y + distance * Math.sin(elevation),
    z: target.z + distance * Math.cos(elevation),
  };
  return { target, position, distance };
}

/** Rectángulo del diagrama en píxeles convertido a metros sobre el piso (x del SVG → x, y del SVG → z). */
export function rectToDiagramBounds(rect: DiagramRect, pxToMeters: number): DiagramBounds {
  return {
    minX: rect.x * pxToMeters,
    minZ: rect.y * pxToMeters,
    maxX: (rect.x + rect.width) * pxToMeters,
    maxZ: (rect.y + rect.height) * pxToMeters,
  };
}
