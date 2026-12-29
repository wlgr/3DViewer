import { DiagramImage2D, DiagramPosition3d, GROUND_POSITION_3D } from '../../../shared/diagram-3d/diagram-svg.models';
import { computeDiagramLayout, computeRealModeK, LayoutOptions, PAD_HEIGHT, Size3 } from './diagram-3d-layout';

const K = 0.05;

function image(id: string, name: string, x: number, y: number, width: number, height: number, position3d: DiagramPosition3d = GROUND_POSITION_3D): DiagramImage2D {
  return {
    id,
    name,
    kind: 'equipment',
    rect: { x, y, width, height },
    center: { x: x + width / 2, y: y + height / 2 },
    activeId: null,
    label: id,
    value: id,
    position3d,
  };
}

function options(mode: 'icon' | 'real', sizes: Record<string, Size3>): LayoutOptions {
  return { mode, pxToMeters: K, modelSizes: new Map(Object.entries(sizes)), contentBounds: null };
}

const PUMP: Size3 = { x: 1, y: 1.6, z: 0.5 };
const TANK: Size3 = { x: 7, y: 7.5, z: 7 };

describe('diagram-3d-layout: posición y escala', () => {
  it('coloca cada equipo en el centro de su ícono × k, sobre la losa', () => {
    const layout = computeDiagramLayout([image('b', 'bomba', 100, 200, 40, 40)], options('icon', { bomba: PUMP }));
    expect(layout.placements[0].position).toEqual({ x: 6, y: PAD_HEIGHT, z: 11 });
  });

  it('en modo Ícono el modelo cabe en el rectángulo del ícono (menor de los dos factores)', () => {
    // Ícono 40×40 px = 2×2 m; bomba 1×0.5 m → x limita: escala 2
    const [pump] = computeDiagramLayout([image('b', 'bomba', 0, 0, 40, 40)], options('icon', { bomba: PUMP })).placements;
    expect(pump.scale).toBeCloseTo(2);
    expect(pump.size).toEqual({ x: 2, y: 3.2, z: 1 });
    expect(pump.hasModel).toBe(true);
  });

  it('girado 90°, el modelo se ajusta al ícono con ancho y profundidad intercambiados', () => {
    // Bomba de 1×0.5 m girada: ocupa 0.5 de ancho y 1 de profundidad; ícono 2×2 m → escala 2
    const options90 = { ...options('icon', { bomba: PUMP }), rotations: new Map([['b', 90 as const]]) };
    const [pump] = computeDiagramLayout([image('b', 'bomba', 0, 0, 40, 40)], options90).placements;
    expect(pump.rotation).toBe(90);
    expect(pump.size).toEqual({ x: 1, y: 3.2, z: 2 });
    expect(pump.pad).toEqual({ width: 1.6, depth: 2.6 });
  });

  it('en modo Real el modelo conserva su tamaño', () => {
    const [tank] = computeDiagramLayout([image('t', 'tanque', 0, 0, 40, 40)], options('real', { tanque: TANK })).placements;
    expect(tank.scale).toBe(1);
    expect(tank.size).toEqual(TANK);
  });

  it('sin modelo es una caja del tamaño del ícono', () => {
    const [box] = computeDiagramLayout([image('m', 'toma-muestra', 0, 0, 20, 40)], options('icon', {})).placements;
    expect(box.hasModel).toBe(false);
    expect(box.size.x).toBeCloseTo(1);
    expect(box.size.z).toBeCloseTo(2);
    expect(box.size.y).toBeCloseTo(0.8);
  });

  it('solo los equipos (no cuadros de medición ni textos) se colocan', () => {
    const text = { ...image('t', 'input-texto', 0, 0, 10, 10), kind: 'text' as const };
    expect(computeDiagramLayout([text, image('b', 'bomba', 0, 0, 40, 40)], options('icon', { bomba: PUMP })).placements.map((p) => p.id)).toEqual(['b']);
  });

  it('cada equipo en el suelo lleva losa; la losa sobresale 0.3 m por lado', () => {
    const [pump] = computeDiagramLayout([image('b', 'bomba', 0, 0, 40, 40)], options('icon', { bomba: PUMP })).placements;
    expect(pump.pad).toEqual({ width: 2.6, depth: 1.6 });
  });
});

describe('diagram-3d-layout: modo Real sin encimar equipos', () => {
  it('aumenta k lo justo para separar dos tanques vecinos', () => {
    // Centros a 100 px en x; tanques de 7 m → hace falta 7·1.1/100 = 0.077 m/px
    const layout = computeDiagramLayout([image('a', 'tanque', 0, 0, 40, 40), image('b', 'tanque', 100, 0, 40, 40)], options('real', { tanque: TANK }));
    expect(layout.pxToMeters).toBeCloseTo(0.077);
    expect(layout.collisions).toEqual([]);
  });

  it('no supera 4 veces el k configurado aunque los íconos estén encimados', () => {
    expect(computeRealModeK([{ image: image('a', 'tanque', 0, 0, 40, 40), size: TANK }, { image: image('b', 'tanque', 1, 1, 40, 40), size: TANK }], K)).toBeCloseTo(K * 4);
  });

  it('si ya caben, k no cambia', () => {
    const layout = computeDiagramLayout([image('a', 'bomba', 0, 0, 40, 40), image('b', 'bomba', 400, 0, 40, 40)], options('real', { bomba: PUMP }));
    expect(layout.pxToMeters).toBe(K);
  });
});

describe('diagram-3d-layout: apilado y elevado', () => {
  it('un equipo sobre otro toma su posición en el piso y queda sobre su parte superior', () => {
    const layout = computeDiagramLayout(
      [image('base', 'tanque', 0, 0, 40, 40), image('top', 'bomba', 0, 200, 40, 40, { mode: 'on-top', baseId: 'base', elevation: 0.5 })],
      options('real', { tanque: TANK, bomba: PUMP }),
    );
    const top = layout.placements.find((p) => p.id === 'top')!;
    expect(top.position).toEqual({ x: 1, y: PAD_HEIGHT + 7.5 + 0.5, z: 1 });
    expect(top.pad).toBeNull();
    expect(top.stackedOn).toBe('base');
    expect(top.platform).toBeNull();
  });

  it('funciona en cadena (C sobre B sobre A)', () => {
    const layout = computeDiagramLayout(
      [
        image('c', 'bomba', 0, 0, 40, 40, { mode: 'on-top', baseId: 'b', elevation: 0 }),
        image('b', 'bomba', 0, 100, 40, 40, { mode: 'on-top', baseId: 'a', elevation: 0 }),
        image('a', 'bomba', 0, 200, 40, 40),
      ],
      options('real', { bomba: PUMP }),
    );
    expect(layout.placements.find((p) => p.id === 'c')!.position.y).toBeCloseTo(PAD_HEIGHT + 1.6 * 2);
  });

  it('sobre plataforma queda a la altura indicada, en su posición, sin losa y con su plataforma', () => {
    // En modo ícono la bomba mide 2 × 3.2 × 1 m: no cabe bajo el techo del skid y va en la torre
    const [pump] = computeDiagramLayout([image('b', 'bomba', 0, 0, 40, 40, { mode: 'elevated', baseId: null, elevation: 3 })], options('icon', { bomba: PUMP })).placements;
    expect(pump.position.x).toBe(1);
    expect(pump.position.y).toBeCloseTo(3);
    expect(pump.pad).toBeNull();
    expect(pump.platform).toMatchObject({ kind: 'tower', grown: false });
    expect(pump.stackedOn).toBeNull();
  });

  it('si la plataforma tuvo que crecer para que quepa el equipo, avisa la altura final', () => {
    const layout = computeDiagramLayout([image('t', 'tanque', 0, 0, 40, 40, { mode: 'elevated', baseId: null, elevation: 1 })], options('real', { tanque: TANK }));
    expect(layout.placements[0].platform!.grown).toBe(true);
    expect(layout.placements[0].position.y).toBeGreaterThan(1);
    expect(layout.warnings[0]).toContain('la plataforma se agrandó');
  });

  it('una plataforma que invade a un vecino en el suelo cuenta como superposición', () => {
    const layout = computeDiagramLayout(
      [image('t', 'tanque', 0, 0, 20, 20, { mode: 'elevated', baseId: null, elevation: 3.6 }), image('p', 'bomba', 30, 0, 20, 20)],
      options('icon', { tanque: { x: 1, y: 1, z: 1 }, bomba: PUMP }),
    );
    expect(layout.collisions).toHaveLength(1);
  });

  it('si la base no existe, el equipo va al suelo con aviso', () => {
    const layout = computeDiagramLayout([image('b', 'bomba', 0, 0, 40, 40, { mode: 'on-top', baseId: 'no-existe', elevation: 0 })], options('icon', { bomba: PUMP }));
    expect(layout.placements[0].position.y).toBe(PAD_HEIGHT);
    expect(layout.placements[0].pad).not.toBeNull();
    expect(layout.warnings.length).toBe(1);
  });

  it('un ciclo (A sobre B, B sobre A) no se cuelga: uno queda en el suelo y el otro encima', () => {
    const layout = computeDiagramLayout(
      [image('a', 'bomba', 0, 0, 40, 40, { mode: 'on-top', baseId: 'b', elevation: 0 }), image('b', 'bomba', 0, 100, 40, 40, { mode: 'on-top', baseId: 'a', elevation: 0 })],
      options('real', { bomba: PUMP }),
    );
    const heights = layout.placements.map((p) => p.position.y).sort();
    expect(heights[0]).toBe(PAD_HEIGHT);
    expect(heights[1]).toBeCloseTo(PAD_HEIGHT + 1.6);
    expect(layout.warnings.length).toBe(1);
  });
});

describe('diagram-3d-layout: choques', () => {
  it('detecta equipos en el suelo que ocupan el mismo espacio', () => {
    const layout = computeDiagramLayout([image('a', 'bomba', 0, 0, 40, 40), image('b', 'bomba', 20, 0, 40, 40)], options('icon', { bomba: PUMP }));
    expect(layout.collisions).toEqual([['a', 'b']]);
  });

  it('un equipo apilado no choca con su base', () => {
    const layout = computeDiagramLayout(
      [image('a', 'bomba', 0, 0, 40, 40), image('b', 'bomba', 0, 100, 40, 40, { mode: 'on-top', baseId: 'a', elevation: 0 })],
      options('icon', { bomba: PUMP }),
    );
    expect(layout.collisions).toEqual([]);
  });
});

describe('diagram-3d-layout: skid compartido', () => {
  const upperOn = (lowerId: string) => ({ mode: 'elevated' as const, baseId: lowerId, elevation: 2.35 });

  it('el skid se centra en el equipo de abajo; cada uno va en su nivel, en la misma vertical', () => {
    const layout = computeDiagramLayout(
      [image('arriba', 'bomba', 0, 0, 20, 20, upperOn('abajo')), image('abajo', 'bomba', 100, 0, 20, 20)],
      options('icon', { bomba: PUMP }),
    );
    const upper = layout.placements.find((p) => p.id === 'arriba')!;
    const lower = layout.placements.find((p) => p.id === 'abajo')!;
    expect(upper.position.x).toBeCloseTo(lower.position.x);
    expect(upper.position.z).toBeCloseTo(lower.position.z);
    expect(upper.position.y).toBeCloseTo(2.35);
    expect(upper.platform).toMatchObject({ kind: 'skid', belowId: 'abajo' });
    expect(lower.position.y).toBeCloseTo(0.2);
    expect(lower.pad).toBeNull();
    expect(lower.underPlatformOf).toBe('arriba');
    expect(layout.collisions).toEqual([]);
    expect(layout.warnings).toEqual([]);
  });

  it('un equipo de abajo que no está en el suelo se ignora con aviso', () => {
    const layout = computeDiagramLayout(
      [image('arriba', 'bomba', 0, 0, 20, 20, upperOn('abajo')), image('abajo', 'bomba', 100, 0, 20, 20, { mode: 'elevated', baseId: null, elevation: 2 })],
      options('icon', { bomba: PUMP }),
    );
    expect(layout.placements.find((p) => p.id === 'arriba')!.platform!.belowId).toBeNull();
    expect(layout.warnings.some((w) => w.includes('no puede ir en el nivel inferior'))).toBe(true);
  });
});

describe('diagram-3d-layout: plataformas en modo Real', () => {
  it('la plataforma cuenta al separar los equipos: un tanque sobre torre no queda encima del vecino', () => {
    const layout = computeDiagramLayout(
      [image('arriba', 'tanque', 0, 0, 40, 40, { mode: 'elevated', baseId: null, elevation: 3.6 }), image('abajo', 'tanque', 0, 72, 40, 40)],
      options('real', { tanque: TANK }),
    );
    expect(layout.pxToMeters).toBeGreaterThan(K);
    expect(layout.collisions).toEqual([]);
  });

  it('un skid compartido cuenta una sola vez: no fuerza a separar las dos bombas que comparten la vertical', () => {
    const layout = computeDiagramLayout(
      [image('arriba', 'bomba', 0, 0, 20, 20, { mode: 'elevated', baseId: 'abajo', elevation: 2.35 }), image('abajo', 'bomba', 200, 0, 20, 20)],
      options('real', { bomba: PUMP }),
    );
    expect(layout.pxToMeters).toBeCloseTo(K);
  });
});
