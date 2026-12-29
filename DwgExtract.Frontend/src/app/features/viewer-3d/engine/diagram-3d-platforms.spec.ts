import { fitPlatform, fitSharedSkid } from './diagram-3d-platforms';

describe('diagram-3d-platforms: plataforma proporcional', () => {
  it('una bomba a la altura recomendada va en el skid a tamaño real', () => {
    const skid = fitPlatform('bomba1', { x: 1.5, y: 1, z: 0.6 }, 2.35);
    expect(skid).toMatchObject({ kind: 'skid', rotation: 0, grown: false });
    expect(skid.scale).toBeCloseTo(1);
    expect(skid.seatHeight).toBeCloseTo(2.35);
  });

  it('se escala sin deformarse para apoyar a la altura pedida', () => {
    // A media escala, bajo el techo quedan 0.82 m: la bomba de 0.7 m cabe
    const skid = fitPlatform('bomba1', { x: 1.5, y: 0.7, z: 0.6 }, 1.175);
    expect(skid.scale).toBeCloseTo(0.5);
    expect(skid.seatHeight).toBeCloseTo(1.175);
    expect(skid.kind).toBe('skid');
    expect(skid.half).toEqual({ x: 1.31, z: 0.73 });
  });

  it('el largo del skid va a lo largo del equipo', () => {
    const skid = fitPlatform('bomba1', { x: 0.6, y: 1, z: 1.5 }, 2.35);
    expect(skid.rotation).toBe(90);
    expect(skid.half.z).toBeGreaterThan(skid.half.x);
  });

  it('un tanque va en la torre', () => {
    const tower = fitPlatform('tanque', { x: 1.3, y: 1.4, z: 1.3 }, 3.6);
    expect(tower).toMatchObject({ kind: 'tower', rotation: 0, grown: false });
    expect(tower.seatHeight).toBeCloseTo(3.6);
  });

  it('si el equipo no cabe en la plataforma a esa altura, crece y lo avisa', () => {
    const tower = fitPlatform('tanque', { x: 7, y: 7.5, z: 7 }, 3.6);
    expect(tower.grown).toBe(true);
    expect(tower.seatHeight).toBeGreaterThan(3.6);
  });

  it('una bomba más alta que el techo del skid va en la torre', () => {
    expect(fitPlatform('bomba', { x: 1, y: 2, z: 0.6 }, 2.35).kind).toBe('tower');
  });

  it('sin pista en el nombre decide la forma: alto o grande → torre; bajo y pequeño → skid', () => {
    expect(fitPlatform('equipo', { x: 1, y: 1.5, z: 1 }, 2).kind).toBe('tower');
    expect(fitPlatform('equipo', { x: 2.5, y: 1, z: 1 }, 2).kind).toBe('tower');
    expect(fitPlatform('equipo', { x: 1.2, y: 0.8, z: 0.8 }, 2).kind).toBe('skid');
  });
});

describe('diagram-3d-platforms: skid compartido', () => {
  const PUMP = { x: 1.5, y: 1, z: 0.6 };

  it('dos bombas a la altura recomendada: skid a tamaño real, con sus dos niveles', () => {
    const skid = fitSharedSkid(PUMP, PUMP, 2.35, 'abajo');
    expect(skid).toMatchObject({ kind: 'skid', belowId: 'abajo', grown: false });
    expect(skid.seatHeight).toBeCloseTo(2.35);
    expect(skid.lowerSeatHeight).toBeCloseTo(0.2);
  });

  it('crece si la bomba de abajo no cabe bajo el piso superior, y nunca pasa a la torre', () => {
    const skid = fitSharedSkid(PUMP, { x: 1, y: 2.5, z: 0.8 }, 2.35, 'abajo');
    expect(skid.kind).toBe('skid');
    expect(skid.grown).toBe(true);
    expect(skid.scale).toBeCloseTo(2.5 / 1.7);
  });

  it('una plataforma sola no tiene equipo abajo; la torre no tiene nivel inferior', () => {
    expect(fitPlatform('bomba1', PUMP, 2.35)).toMatchObject({ belowId: null });
    expect(fitPlatform('tanque', PUMP, 3.6).lowerSeatHeight).toBeNull();
  });
});
