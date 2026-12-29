import { classifyJunction, flangeGeometry, junctionFittingGeometry, pipeSupports, sleeperTransform, supportGeometry } from './diagram-3d-fittings';
import { PipeSegment3 } from './diagram-3d-pipe-path';

const E = { x: 1, z: 0 };
const W = { x: -1, z: 0 };
const N = { x: 0, z: -1 };
const S = { x: 0, z: 1 };
const H = 0.45;
const line = (from: [number, number, number], to: [number, number, number]): PipeSegment3 => ({
  type: 'line',
  from: { x: from[0], y: from[1], z: from[2] },
  to: { x: to[0], y: to[1], z: to[2] },
});

describe('diagram-3d-fittings: pieza de cada unión', () => {
  it('te: dos tuberías alineadas y una derivación', () => {
    expect(classifyJunction([N, E, S])).toEqual({ kind: 'tee', main: [0, 2], branches: [1] });
  });

  it('acepta una pequeña desviación de la alineación', () => {
    const almostWest = { x: -Math.cos(0.1), z: Math.sin(0.1) };
    expect(classifyJunction([E, almostWest, S]).kind).toBe('tee');
  });

  it('cruz: dos pares alineados', () => {
    expect(classifyJunction([E, N, W, S]).kind).toBe('cross');
  });

  it('colector: sin tuberías alineadas, o más derivaciones', () => {
    const diagonal = { x: Math.SQRT1_2, z: Math.SQRT1_2 };
    expect(classifyJunction([E, S, diagonal])).toEqual({ kind: 'manifold', main: null, branches: [0, 1, 2] });
    expect(classifyJunction([N, S, E, diagonal, { x: -Math.SQRT1_2, z: Math.SQRT1_2 }]).kind).toBe('manifold');
  });

  it('una te tiene cuerpo y un manguito; un colector, núcleo y un manguito por tubería', () => {
    expect(junctionFittingGeometry({ x: 0, y: H, z: 0 }, [N, E, S], 0.05)).toHaveLength(2);
    expect(junctionFittingGeometry({ x: 0, y: H, z: 0 }, [E, S, { x: Math.SQRT1_2, z: Math.SQRT1_2 }], 0.05)).toHaveLength(4);
  });
});

describe('diagram-3d-fittings: bridas', () => {
  it('el disco queda antes de la cara de la boquilla, más ancho que el tubo', () => {
    const [disc] = flangeGeometry({ x: 2, y: H, z: 0 }, { x: 1, y: 0, z: 0 }, 0.05);
    disc.computeBoundingBox();
    expect(disc.boundingBox!.max.x).toBeCloseTo(2);
    expect(disc.boundingBox!.max.y - H).toBeCloseTo(0.1);
  });

  it('la brida ciega tapa el extremo por fuera', () => {
    const [disc] = flangeGeometry({ x: 2, y: H, z: 0 }, { x: 1, y: 0, z: 0 }, 0.05, true);
    disc.computeBoundingBox();
    expect(disc.boundingBox!.min.x).toBeCloseTo(2);
  });
});

describe('diagram-3d-fittings: soportes', () => {
  it('uno cada 3 m en un tramo recto, lejos de sus extremos', () => {
    const supports = pipeSupports([line([0, H, 0], [10, H, 0])], 0.05);
    expect(supports.map((s) => +s.position.x.toFixed(2))).toEqual([0.5, 3.5, 6.5, 9.5]);
    expect(supports.every((s) => s.kind === 'sleeper' && s.along.x === 1)).toBe(true);
  });

  it('un tramo corto lleva uno en el medio; uno muy corto, ninguno', () => {
    expect(pipeSupports([line([0, H, 0], [0, H, 2])], 0.05).map((s) => s.position.z)).toEqual([1]);
    expect(pipeSupports([line([0, H, 0], [1, H, 0])], 0.05)).toEqual([]);
  });

  it('no pone soportes sobre los equipos', () => {
    const supports = pipeSupports([line([0, H, 0], [10, H, 0])], 0.05, (x) => x > 3 && x < 7);
    expect(supports.map((s) => +s.position.x.toFixed(2))).toEqual([0.5, 9.5]);
  });

  it('tubería elevada: poste de acero; subida: apoyo bajo su codo inferior', () => {
    const path = [line([0, H, 0], [2, H, 0]), line([2, H, 0], [2, 2.5, 0]), line([2, 2.5, 0], [5, 2.5, 0])];
    const supports = pipeSupports(path, 0.05);
    expect(supports.map((s) => [s.kind, +s.position.x.toFixed(2), s.position.y])).toEqual([
      ['sleeper', 1, H],
      ['sleeper', 2, H],
      ['post', 3.5, 2.5],
    ]);
  });

  it('el durmiente llega del suelo a la parte inferior del tubo', () => {
    const [sleeper] = supportGeometry({ position: { x: 0, y: H, z: 0 }, along: E, kind: 'sleeper' }, 0.05).concrete;
    sleeper.computeBoundingBox();
    expect(sleeper.boundingBox!.min.y).toBeCloseTo(0);
    expect(sleeper.boundingBox!.max.y).toBeCloseTo(0.4);
  });
});

describe('diagram-3d-fittings: durmiente prefabricado', () => {
  // Como el modelo: bloque semienterrado (base a −0.28 m) y platina hasta 0.09 m: 0.37 m de alto
  const MODEL = { minY: -0.28, height: 0.37 };

  it('apoyado en el suelo, con la platina tocando la parte inferior del tubo', () => {
    const t = sleeperTransform({ position: { x: 2, y: H, z: 5 }, along: E, kind: 'sleeper' }, 0.05, MODEL);
    expect(t.scaleY).toBeCloseTo(0.4 / 0.37);
    // Base en el suelo: −0.28 × escala + y = 0; arriba: (0.09) × escala + y = 0.4
    expect(MODEL.minY * t.scaleY + t.y).toBeCloseTo(0);
    expect((MODEL.minY + MODEL.height) * t.scaleY + t.y).toBeCloseTo(0.4);
    expect([t.x, t.z]).toEqual([2, 5]);
  });

  it('cruza bajo el tubo: el eje z del modelo sigue la dirección del tubo', () => {
    expect(sleeperTransform({ position: { x: 0, y: H, z: 0 }, along: S, kind: 'sleeper' }, 0.05, MODEL).rotationY).toBeCloseTo(0);
    expect(sleeperTransform({ position: { x: 0, y: H, z: 0 }, along: E, kind: 'sleeper' }, 0.05, MODEL).rotationY).toBeCloseTo(Math.PI / 2);
  });
});
