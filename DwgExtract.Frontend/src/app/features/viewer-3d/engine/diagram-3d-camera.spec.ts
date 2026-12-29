import { computeCameraFit, rectToDiagramBounds } from './diagram-3d-camera';

describe('diagram-3d-camera: encuadre de la cámara', () => {
  it('mira al centro del diagrama, sobre el piso', () => {
    const fit = computeCameraFit({ minX: 10, minZ: 20, maxX: 50, maxZ: 80 }, 45, 1.5);
    expect(fit.target).toEqual({ x: 30, y: 0, z: 50 });
  });

  it('se ubica frente al diagrama (lado +z), elevada según el ángulo', () => {
    const fit = computeCameraFit({ minX: 0, minZ: 0, maxX: 40, maxZ: 30 }, 45, 2, 37);
    const elevation = (37 * Math.PI) / 180;
    expect(fit.position.x).toBeCloseTo(20);
    expect(fit.position.y).toBeCloseTo(fit.distance * Math.sin(elevation));
    expect(fit.position.z).toBeCloseTo(15 + fit.distance * Math.cos(elevation));
  });

  it('aleja la cámara lo suficiente para que el ancho quepa, contando que el borde cercano se ve más grande', () => {
    // 40×30 m con aspecto 2: tan(fov horizontal / 2) = 2·tan(22.5°); manda el ancho
    const fit = computeCameraFit({ minX: 0, minZ: 0, maxX: 40, maxZ: 30 }, 45, 2, 37, 1.1);
    const halfTan = Math.tan((22.5 * Math.PI) / 180);
    const nearEdge = 15 * Math.cos((37 * Math.PI) / 180);
    expect(fit.distance).toBeCloseTo((20 / (2 * halfTan) + nearEdge) * 1.1);
  });

  it('un diagrama ancho queda más cerca que si se encuadrara como un círculo', () => {
    const wide = computeCameraFit({ minX: 0, minZ: 0, maxX: 85, maxZ: 30 }, 45, 1.45);
    const circleDistance = (Math.hypot(85, 30) / 2) * 1.1 / Math.sin((22.5 * Math.PI) / 180);
    expect(wide.distance).toBeLessThan(circleDistance * 0.8);
  });

  it('en pantallas angostas usa el ángulo horizontal y se aleja más', () => {
    const bounds = { minX: 0, minZ: 0, maxX: 40, maxZ: 30 };
    expect(computeCameraFit(bounds, 45, 0.5).distance).toBeGreaterThan(computeCameraFit(bounds, 45, 2).distance);
  });

  it('desde arriba queda sobre el centro y el diagrama completo cabe en el ángulo vertical', () => {
    const bounds = { minX: 0, minZ: 0, maxX: 40, maxZ: 30 };
    const top = computeCameraFit(bounds, 45, 1, 89.9);
    expect(top.position.x).toBeCloseTo(20);
    expect(top.position.z).toBeCloseTo(15, 0);
    // Media profundidad (15 m) dentro de la mitad del ángulo vertical (22.5°), con el margen de 1.1
    expect(top.distance).toBeGreaterThanOrEqual(15 / Math.tan((22.5 * Math.PI) / 180));
  });

  it('no se acerca de más cuando el diagrama es diminuto', () => {
    const tiny = computeCameraFit({ minX: 0, minZ: 0, maxX: 0.1, maxZ: 0.1 }, 45, 1);
    const fiveMeters = computeCameraFit({ minX: 0, minZ: 0, maxX: 10, maxZ: 0 }, 45, 1);
    expect(tiny.distance).toBeCloseTo(fiveMeters.distance);
  });
});

describe('diagram-3d-camera: tamaño del diagrama en metros', () => {
  it('convierte el rectángulo en píxeles a metros (y del SVG → z)', () => {
    expect(rectToDiagramBounds({ x: 100, y: 50, width: 800, height: 600 }, 0.05)).toEqual({ minX: 5, minZ: 2.5, maxX: 45, maxZ: 32.5 });
  });
});
