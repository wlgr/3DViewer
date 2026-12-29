import { PipeSegment3 } from './diagram-3d-pipe-path';
import { boxEntry, endDistance, pathAroundBox, PlanBox, PortAnchor, RaisedEquipment, routeToEquipment, routeToRaisedEquipment, SurfaceAnchor, trimAtArea } from './diagram-3d-pipe-routing';

const H = 0.45;
const line = (from: [number, number, number], to: [number, number, number]): PipeSegment3 => ({
  type: 'line',
  from: { x: from[0], y: from[1], z: from[2] },
  to: { x: to[0], y: to[1], z: to[2] },
});
/** Puntos por los que pasa el recorrido (inicio de cada tramo y final). */
const points = (path: PipeSegment3[]) => [path[0].from, ...path.map((s) => s.to)].map((p) => [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]);

// Equipo centrado en (10, 0): su área (con losa) va de 9 a 11 en x y en z
const AREA: PlanBox = { minX: 9, maxX: 11, minZ: -1, maxZ: 1 };
/** Boquilla en la cara izquierda del equipo, mirando a −x, a 0.4 m de altura. */
const LEFT_PORT: PortAnchor = { kind: 'port', position: { x: 9.6, y: 0.4, z: 0 }, direction: { x: -1, y: 0, z: 0 }, stub: 0.2 };

describe('diagram-3d-pipe-routing: corte en el área del equipo', () => {
  it('corta la tubería donde entra al área si su final está dentro', () => {
    const { kept, last } = trimAtArea([line([0, H, 0], [10, H, 0])], AREA);
    expect(last.x).toBeCloseTo(9, 3);
    expect(kept.length).toBe(1);
  });

  it('si el final queda fuera (hueco), no corta nada', () => {
    const path = [line([0, H, 0], [8.5, H, 0])];
    expect(trimAtArea(path, AREA)).toEqual({ kept: path, last: { x: 8.5, y: H, z: 0 } });
  });
});

describe('diagram-3d-pipe-routing: boquilla horizontal', () => {
  it('llegando alineada: recto hasta el tramo de salida, baja a la altura de la boquilla y entra', () => {
    const routed = routeToEquipment([line([0, H, 0], [9.9, H, 0])], 'end', LEFT_PORT, AREA, H);
    expect(points(routed)).toEqual([
      [0, H, 0],
      [9, H, 0],
      [9.4, H, 0],
      [9.4, 0.4, 0],
      [9.6, 0.4, 0],
    ]);
    expect(endDistance(routed, 'end', LEFT_PORT.position)).toBeCloseTo(0);
  });

  it('llegando desplazada a un costado: en L para alinearse con la boquilla', () => {
    const routed = routeToEquipment([line([0, H, 0.5], [9.9, H, 0.5])], 'end', LEFT_PORT, AREA, H);
    expect(points(routed)).toEqual([
      [0, H, 0.5],
      [9, H, 0.5],
      [9, H, 0],
      [9.4, H, 0],
      [9.4, 0.4, 0],
      [9.6, 0.4, 0],
    ]);
  });

  it('llegando por detrás de la boquilla: en U hasta quedar frente a ella', () => {
    // Llega desde la derecha (lado +x) a una boquilla que mira a −x
    const routed = routeToEquipment([line([20, H, 0.5], [10.2, H, 0.5])], 'end', LEFT_PORT, AREA, H);
    const xs = points(routed).map((p) => p[0]);
    expect(Math.min(...xs)).toBeLessThan(9.4); // sale por delante de la boquilla
    expect(endDistance(routed, 'end', LEFT_PORT.position)).toBeCloseTo(0);
  });

  it('funciona igual con el inicio de la tubería (salida del equipo)', () => {
    const routed = routeToEquipment([line([9.9, H, 0], [0, H, 0])], 'start', LEFT_PORT, AREA, H);
    expect(endDistance(routed, 'start', LEFT_PORT.position)).toBeCloseTo(0);
    expect(routed[routed.length - 1].to).toEqual({ x: 0, y: H, z: 0 });
  });
});

describe('diagram-3d-pipe-routing: boquilla vertical', () => {
  it('sube junto al equipo, pasa por encima y baja a la boquilla', () => {
    const top: PortAnchor = { kind: 'port', position: { x: 10, y: 1, z: 0 }, direction: { x: 0, y: 1, z: 0 }, stub: 0.2 };
    const routed = routeToEquipment([line([0, H, 0], [9.9, H, 0])], 'end', top, AREA, H);
    expect(points(routed)).toEqual([
      [0, H, 0],
      [9, H, 0],
      [9, 1.2, 0],
      [10, 1.2, 0],
      [10, 1, 0],
    ]);
  });
});

describe('diagram-3d-pipe-routing: superficie sin boquilla', () => {
  const MODEL: PlanBox = { minX: 9.5, maxX: 10.5, minZ: -0.5, maxZ: 0.5 };

  it('termina donde el rayo toca el modelo, un poco adentro', () => {
    const surface: SurfaceAnchor = { kind: 'surface', center: { x: 10, y: 0, z: 0 }, modelBox: MODEL, hit: () => ({ x: 9.8, y: H, z: 0 }) };
    const routed = routeToEquipment([line([0, H, 0], [8.5, H, 0])], 'end', surface, AREA, H);
    expect(routed[routed.length - 1].to.x).toBeCloseTo(9.82);
  });

  it('si el rayo no toca la geometría, termina en la cara de la caja del modelo', () => {
    const surface: SurfaceAnchor = { kind: 'surface', center: { x: 10, y: 0, z: 0 }, modelBox: MODEL, hit: () => null };
    const routed = routeToEquipment([line([0, H, 0], [8.5, H, 0])], 'end', surface, AREA, H);
    expect(routed[routed.length - 1].to.x).toBeCloseTo(9.52);
  });

  it('boxEntry: entrada de un rayo horizontal a una caja', () => {
    expect(boxEntry({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, MODEL)).toEqual({ x: 9.5, y: 0, z: 0 });
    expect(boxEntry({ x: 0, y: 0, z: 3 }, { x: 1, y: 0, z: 0 }, MODEL)).toBeNull();
  });
});

describe('diagram-3d-pipe-routing: equipo elevado o sobre otro', () => {
  // Equipo de 1.5 m de alto con su parte inferior a 1.5 m; lo que lo sostiene ocupa AREA. Tubo de 0.2 m: la subida va
  // a 0.1 + 0.15 m del área (x de 8.75 a 11.25, z de −1.25 a 1.25)
  const RAISED: RaisedEquipment = { bottom: 1.5, top: 3, clearArea: AREA, originalArea: null };
  const MODEL: PlanBox = { minX: 9.4, maxX: 10.6, minZ: -0.6, maxZ: 0.6 };
  const SURFACE: SurfaceAnchor = { kind: 'surface', center: { x: 10, y: 1.5, z: 0 }, modelBox: MODEL, hit: () => null };

  it('sin boquillas: llega a un costado, sube por fuera y entra un poco por encima de su parte inferior', () => {
    const routed = routeToRaisedEquipment([line([0, H, 0], [9.9, H, 0])], 'end', SURFACE, RAISED, H, 0.2);
    // Entra a 1.5 + 25 % de 1.5 m = 1.875 m
    expect(points(routed)).toEqual([
      [0, H, 0],
      [8.75, H, 0],
      [8.75, 1.875, 0],
      [9.42, 1.875, 0],
    ]);
  });

  it('con boquilla: sube frente a ella hasta su altura y entra recto', () => {
    const port: PortAnchor = { kind: 'port', position: { x: 9.6, y: 2, z: 0 }, direction: { x: -1, y: 0, z: 0 }, stub: 0.2 };
    const routed = routeToRaisedEquipment([line([0, H, 0], [9.9, H, 0])], 'end', port, RAISED, H, 0.2);
    expect(points(routed)).toEqual([
      [0, H, 0],
      [8.75, H, 0],
      [8.75, 2, 0],
      [9.4, 2, 0],
      [9.6, 2, 0],
    ]);
  });

  it('sobre otro equipo: la flecha termina donde estaba su ícono y la tubería va hasta su nueva posición', () => {
    // En el 2D el ícono estaba 5 m al norte (z = −5)
    const moved: RaisedEquipment = { ...RAISED, originalArea: { minX: 9, maxX: 11, minZ: -6, maxZ: -4 } };
    const routed = routeToRaisedEquipment([line([0, H, -5], [9.9, H, -5])], 'end', SURFACE, moved, H, 0.2);
    // Corta en el ícono (x = 9), baja hacia el lado norte frente a la mitad central y sube junto a él
    expect(points(routed).slice(0, 5)).toEqual([
      [0, H, -5],
      [9, H, -5],
      [9.375, H, -5],
      [9.375, H, -1.25],
      [9.375, 1.875, -1.25],
    ]);
    expect(routed[routed.length - 1].to.y).toBeCloseTo(1.875);
  });

  it('funciona igual con el inicio de la tubería', () => {
    const routed = routeToRaisedEquipment([line([9.9, H, 0], [0, H, 0])], 'start', SURFACE, RAISED, H, 0.2);
    expect(points(routed)[0]).toEqual([9.42, 1.875, 0]);
    expect(points(routed).at(-1)).toEqual([0, H, 0]);
  });

  it('pathAroundBox: en L desde su lado y bordeando la caja desde el lado opuesto', () => {
    const box: PlanBox = { minX: 0, maxX: 2, minZ: 0, maxZ: 2 };
    const to = { x: 1, y: H, z: 0 };
    const side = { axis: 'z', sign: -1 } as const;
    expect(pathAroundBox({ x: 5, y: H, z: -3 }, to, side, box)).toEqual([{ x: 1, y: H, z: -3 }, to]);
    expect(pathAroundBox({ x: 1.5, y: H, z: 5 }, to, side, box)).toEqual([{ x: 2, y: H, z: 5 }, { x: 2, y: H, z: 0 }, to]);
  });
});
