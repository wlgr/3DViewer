import { buildPipeNetwork, mergeTwoWayJunctions, PipeCrossing, PipeNetwork, PipeRun, splitSegments, withoutDanglingRuns, withoutEnclosedLoops } from './diagram-pipe-network';
import { DiagramArrow2D, DiagramImage2D, DiagramPoint, DiagramScene2D, DiagramSegment2D, GROUND_POSITION_3D } from './diagram-svg.models';
import { computeDiagramTopology } from './diagram-topology';

function arrow(id: string, points: DiagramPoint[], hasHead = true): DiagramArrow2D {
  return {
    id,
    segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
    start: points[0],
    end: points[points.length - 1],
    hasHead,
    color: '#000000',
    strokeWidth: 1,
    activeId: null,
  };
}

function equipment(id: string, x: number, y: number): DiagramImage2D {
  return {
    id,
    name: id,
    kind: 'equipment',
    rect: { x, y, width: 40, height: 40 },
    center: { x: x + 20, y: y + 20 },
    activeId: null,
    label: id,
    value: '',
    position3d: GROUND_POSITION_3D,
  };
}

function network(arrows: DiagramArrow2D[], images: DiagramImage2D[] = []) {
  const scene: DiagramScene2D = { viewBox: null, contentBounds: null, images, arrows, warnings: [] };
  return buildPipeNetwork(arrows, computeDiagramTopology(scene));
}

const endPoints = (segments: DiagramSegment2D[]) => [segments[0].from, segments[segments.length - 1].to];

describe('diagram-pipe-network: continuaciones', () => {
  it('dos flechas seguidas (la punta queda 1.5 px antes) forman una sola tubería', () => {
    const net = network([arrow('a', [{ x: 0, y: 0 }, { x: 98.5, y: 0 }]), arrow('b', [{ x: 100, y: 0 }, { x: 100, y: 100 }])]);
    expect(net.runs.length).toBe(1);
    expect(net.runs[0].arrowIds).toEqual(['a', 'b']);
    expect(net.runs[0].flowConsistent).toBe(true);
    // El punto de unión es el mismo para las dos (sin hueco)
    expect(net.runs[0].segments[0].to).toEqual(net.runs[0].segments[1].from);
    expect(net.junctions).toEqual([]);
    expect(net.freeEnds.length).toBe(2);
  });

  it('una flecha dibujada al revés se invierte y la tubería queda en el sentido del flujo', () => {
    // a va de 0 a 100; b llega a 100 desde 100,100 (punta contra punta): sentidos opuestos
    const opposite = network([arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }]), arrow('b', [{ x: 100, y: 100 }, { x: 100, y: 1 }])]);
    expect(opposite.runs.length).toBe(1);
    expect(opposite.runs[0].flowConsistent).toBe(false);

    // Las dos al revés del recorrido: se invierte la tubería completa
    const reversed = network([arrow('a', [{ x: 100, y: 0 }, { x: 0, y: 0 }]), arrow('b', [{ x: 100, y: 100 }, { x: 100, y: 1 }])]);
    expect(reversed.runs[0].flowConsistent).toBe(true);
    expect(endPoints(reversed.runs[0].segments)[1]).toEqual({ x: 0, y: 0 });
  });
});

describe('diagram-pipe-network: uniones', () => {
  it('tres flechas en un mismo punto forman una unión en T', () => {
    const net = network([
      arrow('a', [{ x: 0, y: 0 }, { x: 99, y: 0 }]),
      arrow('b', [{ x: 200, y: 0 }, { x: 101, y: 0 }]),
      arrow('c', [{ x: 100, y: 0 }, { x: 100, y: 100 }]),
    ]);
    expect(net.junctions).toEqual([expect.objectContaining({ degree: 3, confidence: 'attached' })]);
    expect(net.runs.length).toBe(3);
    expect(net.runs.every((r) => r.start.kind === 'junction' || r.end.kind === 'junction')).toBe(true);
  });

  it('una flecha que termina en medio de otra la corta en dos y crea la unión', () => {
    const net = network([arrow('colector', [{ x: 0, y: 0 }, { x: 300, y: 0 }]), arrow('ramal', [{ x: 150, y: 100 }, { x: 150, y: 1.5 }])]);
    expect(net.junctions).toEqual([expect.objectContaining({ point: { x: 150, y: 0 }, degree: 3 })]);
    expect(net.runs.length).toBe(3);
    // El ramal llega exactamente al eje del colector
    const branch = net.runs.find((r) => r.arrowIds[0] === 'ramal')!;
    expect(endPoints(branch.segments)[1]).toEqual({ x: 150, y: 0 });
  });

  it('varias flechas desde un punto en medio de otra forman una cruz', () => {
    const net = network([
      arrow('colector', [{ x: 0, y: 0 }, { x: 300, y: 0 }]),
      arrow('r1', [{ x: 150, y: 0 }, { x: 100, y: -100 }]),
      arrow('r2', [{ x: 150, y: 0 }, { x: 200, y: -100 }]),
      arrow('r3', [{ x: 150, y: 0 }, { x: 150, y: -100 }]),
    ]);
    expect(net.junctions).toEqual([expect.objectContaining({ degree: 5 })]);
    expect(net.runs.length).toBe(5);
  });

  it('a 8 px apuntando al tramo: unión deducida; pasando de largo: extremo libre', () => {
    const toward = network([arrow('colector', [{ x: 0, y: 0 }, { x: 300, y: 0 }]), arrow('ramal', [{ x: 150, y: 100 }, { x: 150, y: 8 }])]);
    expect(toward.junctions).toEqual([expect.objectContaining({ confidence: 'inferred' })]);

    const parallel = network([arrow('colector', [{ x: 0, y: 0 }, { x: 300, y: 0 }]), arrow('ramal', [{ x: 100, y: 8 }, { x: 150, y: 8 }])]);
    expect(parallel.junctions).toEqual([]);
    expect(parallel.runs.length).toBe(2);
  });

  it('las conexiones con equipos se conservan en los extremos de la tubería', () => {
    const tank = equipment('tanque', 300, -20);
    const net = network([arrow('a', [{ x: 0, y: 0 }, { x: 148.5, y: 0 }]), arrow('b', [{ x: 150, y: 0 }, { x: 299, y: 0 }])], [tank]);
    expect(net.runs.length).toBe(1);
    expect(net.runs[0].start).toEqual({ kind: 'free' });
    expect(net.runs[0].end).toMatchObject({ kind: 'equipment', connection: { equipmentId: 'tanque', role: 'inlet' } });
  });

  it('sin uniones, cada flecha es su propia tubería', () => {
    const net = network([arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }]), arrow('b', [{ x: 0, y: 100 }, { x: 100, y: 100 }])]);
    expect(net.runs.map((r) => r.arrowIds)).toEqual([['a'], ['b']]);
    expect(net.freeEnds.length).toBe(4);
  });
});

describe('diagram-pipe-network: cruces', () => {
  it('una línea cortada por el hueco de un cruce sigue de largo: dos tuberías, sin unión, con su cruce', () => {
    // El hueco ya cerrado: los dos lados de la vertical llegan al eje de la horizontal
    const net = network([
      arrow('troncal', [{ x: 0, y: 0 }, { x: 300, y: 0 }], false),
      arrow('arriba', [{ x: 150, y: -100 }, { x: 150, y: 0 }], false),
      arrow('abajo', [{ x: 150, y: 0 }, { x: 150, y: 100 }], false),
    ]);
    expect(net.junctions).toEqual([]);
    expect(net.runs.length).toBe(2);
    const vertical = net.runs.find((r) => r.arrowIds.includes('arriba'))!;
    expect(vertical.arrowIds).toEqual(['arriba', 'abajo']);
    expect(net.runs.find((r) => r.arrowIds.includes('troncal'))!.arrowIds).toEqual(['troncal']);
    expect(net.crossings).toEqual([expect.objectContaining({ point: { x: 150, y: 0 }, brokenRunId: vertical.id })]);
  });

  it('si una de las dos termina en el encuentro es una te, no un cruce', () => {
    const net = network([arrow('troncal', [{ x: 0, y: 0 }, { x: 300, y: 0 }], false), arrow('ramal', [{ x: 150, y: 100 }, { x: 150, y: 0 }], false)]);
    expect(net.junctions).toEqual([expect.objectContaining({ degree: 3 })]);
    expect(net.crossings).toEqual([]);
  });

  it('dos tuberías que se atraviesan en medio de sus tramos (sin hueco) se registran como cruce', () => {
    const net = network([arrow('h', [{ x: 0, y: 0 }, { x: 300, y: 0 }], false), arrow('v', [{ x: 100, y: -100 }, { x: 100, y: 100 }], false)]);
    expect(net.runs.length).toBe(2);
    expect(net.junctions).toEqual([]);
    expect(net.crossings).toEqual([expect.objectContaining({ point: { x: 100, y: 0 }, brokenRunId: null })]);
  });

  it('cuatro tramos en ángulo que no forman dos rectas siguen siendo una unión', () => {
    const net = network([
      arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false),
      arrow('b', [{ x: 100, y: 0 }, { x: 200, y: 0 }], false),
      arrow('c', [{ x: 100, y: 0 }, { x: 100, y: 100 }], false),
      arrow('d', [{ x: 100, y: 0 }, { x: 150, y: -100 }], false),
    ]);
    expect(net.junctions).toEqual([expect.objectContaining({ degree: 4 })]);
    expect(net.crossings).toEqual([]);
  });
});

describe('diagram-pipe-network: cortes', () => {
  it('cortar una curva conserva su forma (De Casteljau)', () => {
    const quad: DiagramSegment2D = { type: 'quad', from: { x: 0, y: 0 }, control: { x: 100, y: 0 }, to: { x: 100, y: 100 } };
    const mid = { x: 75, y: 25 }; // punto de la curva en t = 0.5
    const [first, second] = splitSegments([quad], [{ segmentIndex: 0, t: 0.5, point: mid }]);
    expect(first).toEqual([{ type: 'quad', from: { x: 0, y: 0 }, control: { x: 50, y: 0 }, to: mid }]);
    expect(second).toEqual([{ type: 'quad', from: mid, control: { x: 100, y: 50 }, to: { x: 100, y: 100 } }]);
  });

  it('dos cortes en el mismo tramo recto', () => {
    const parts = splitSegments(
      [{ type: 'line', from: { x: 0, y: 0 }, to: { x: 300, y: 0 } }],
      [
        { segmentIndex: 0, t: 1 / 3, point: { x: 100, y: 0 } },
        { segmentIndex: 0, t: 2 / 3, point: { x: 200, y: 0 } },
      ],
    );
    expect(parts.map((p) => endPoints(p))).toEqual([
      [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      [{ x: 100, y: 0 }, { x: 200, y: 0 }],
      [{ x: 200, y: 0 }, { x: 300, y: 0 }],
    ]);
  });
});

describe('diagram-pipe-network: nodos del P&ID', () => {
  const scene = (arrows: DiagramArrow2D[]): DiagramScene2D => ({ viewBox: null, contentBounds: null, images: [], arrows, warnings: [] });
  const withStops = (arrows: DiagramArrow2D[], stops: { id: string; point: DiagramPoint }[]) => buildPipeNetwork(arrows, computeDiagramTopology(scene(arrows)), { stops });

  it('dos tramos alineados que se tocan en un nodo son dos tuberías (no una continuación)', () => {
    const net = withStops([arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false), arrow('b', [{ x: 100, y: 0 }, { x: 200, y: 0 }], false)], [{ id: 'N', point: { x: 100, y: 0 } }]);
    expect(net.runs.length).toBe(2);
    expect(net.junctions).toEqual([]);
    expect(net.nodes).toEqual([{ id: 'N', point: { x: 100, y: 0 }, runIds: net.runs.map((r) => r.id) }]);
    expect(net.runs.every((r) => r.start.kind === 'node' || r.end.kind === 'node')).toBe(true);
  });

  it('en un nodo cuatro tramos en cruz no son un cruce: cada uno termina en el nodo', () => {
    const c = { x: 100, y: 0 };
    const net = withStops(
      [
        arrow('a', [{ x: 0, y: 0 }, c], false),
        arrow('b', [c, { x: 200, y: 0 }], false),
        arrow('c', [{ x: 100, y: -100 }, c], false),
        arrow('d', [c, { x: 100, y: 100 }], false),
      ],
      [{ id: 'N', point: c }],
    );
    expect(net.crossings).toEqual([]);
    expect(net.junctions).toEqual([]);
    expect(net.nodes[0].runIds.length).toBe(4);
  });

  it('una tubería que termina en un nodo sin nada más queda unida a él, no libre', () => {
    const net = withStops([arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }], false)], [{ id: 'N', point: { x: 100, y: 0 } }]);
    expect(net.runs[0].end).toEqual({ kind: 'node', nodeId: 'N' });
    expect(net.freeEnds).toEqual([{ x: 0, y: 0 }]);
  });
});

describe('withoutDanglingRuns', () => {
  const run = (id: string, start: PipeRun['start'], end: PipeRun['end']): PipeRun => ({
    id,
    arrowIds: [id],
    segments: [{ type: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }],
    start,
    end,
    color: '#000000',
    strokeWidth: 1,
    activeId: null,
    flowConsistent: true,
  });
  const atJ = (junctionId: string) => ({ kind: 'junction' as const, junctionId });
  const free = { kind: 'free' as const };
  const pump = { kind: 'equipment' as const, connection: { equipmentId: 'P1' } as never };

  it('quita las tuberías con un extremo libre y deja de nombrarlas en uniones, cruces y nodos', () => {
    const network: PipeNetwork = {
      runs: [run('troncal-a', pump, atJ('T')), run('troncal-b', atJ('T'), atJ('U')), run('ramal-suelto', atJ('T'), free), run('fin', atJ('U'), { kind: 'node', nodeId: 'N' }), run('sola', free, free)],
      junctions: [
        { id: 'T', point: { x: 0, y: 0 }, degree: 3, confidence: 'attached' },
        { id: 'U', point: { x: 1, y: 0 }, degree: 2, confidence: 'attached' },
      ],
      crossings: [{ id: 'X', point: { x: 0, y: 0 }, runIds: ['troncal-b', 'ramal-suelto'], brokenRunId: null } as PipeCrossing],
      nodes: [{ id: 'N', point: { x: 2, y: 0 }, runIds: ['fin', 'sola'] }],
      freeEnds: [{ x: 9, y: 9 }],
    };
    const result = withoutDanglingRuns(network);
    expect(result.runs.map((r) => r.id)).toEqual(['troncal-a', 'troncal-b', 'fin']);
    expect(result.removed.map((r) => r.id)).toEqual(['ramal-suelto', 'sola']);
    // La te queda con dos tuberías (un codo); la unión U sigue igual
    expect(result.junctions.map((j) => [j.id, j.degree])).toEqual([['T', 2], ['U', 2]]);
    expect(result.crossings).toEqual([]);
    expect(result.nodes[0].runIds).toEqual(['fin']);
    expect(result.freeEnds).toEqual([]);
  });
});

describe('mergeTwoWayJunctions', () => {
  const p = (x: number, y: number) => ({ x, y });
  const run = (id: string, points: { x: number; y: number }[], start: PipeRun['start'], end: PipeRun['end'], color = '#ff0000'): PipeRun => ({
    id,
    arrowIds: [id],
    segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
    start,
    end,
    color,
    strokeWidth: 4,
    activeId: null,
    flowConsistent: true,
  });
  const atJ = (junctionId: string) => ({ kind: 'junction' as const, junctionId });
  const pump = (id: string) => ({ kind: 'equipment' as const, connection: { equipmentId: id } as never });
  const junction = (id: string, degree: number) => ({ id, point: p(0, 0), degree, confidence: 'attached' as const });

  it('une en una sola tubería las dos que llegan a una esquina, también en cadena, y quita esas uniones', () => {
    // a: P1 → J ; b: K → J (al revés) ; c: K → P2
    const network: PipeNetwork = {
      runs: [run('a', [p(0, 0), p(10, 0)], pump('P1'), atJ('J')), run('b', [p(10, 10), p(10, 0)], atJ('K'), atJ('J')), run('c', [p(10, 10), p(20, 10)], atJ('K'), pump('P2'))],
      junctions: [junction('J', 2), junction('K', 2)],
      crossings: [{ id: 'X', point: p(5, 0), runIds: ['c', 'z'], brokenRunId: 'c' } as PipeCrossing],
      nodes: [],
      freeEnds: [],
    };
    const result = mergeTwoWayJunctions(network);
    expect(result.runs.length).toBe(1);
    const [joined] = result.runs;
    expect(joined.arrowIds).toEqual(['a', 'b', 'c']);
    expect([joined.segments[0].from, joined.segments[joined.segments.length - 1].to]).toEqual([p(0, 0), p(20, 10)]);
    expect([joined.start, joined.end]).toEqual([pump('P1'), pump('P2')]);
    expect(result.junctions).toEqual([]);
    expect(result.crossings[0].runIds).toEqual([joined.id, 'z']);
    expect(result.crossings[0].brokenRunId).toBe(joined.id);
  });

  it('con colores distintos las deja separadas y marca la unión como codo; una te no se toca', () => {
    const network: PipeNetwork = {
      runs: [
        run('amarilla', [p(0, 0), p(10, 0)], pump('P1'), atJ('J'), '#ffff00'),
        run('roja', [p(10, 0), p(10, 10)], atJ('J'), atJ('T')),
        run('r2', [p(10, 10), p(20, 10)], atJ('T'), pump('P2')),
        run('r3', [p(10, 10), p(10, 20)], atJ('T'), pump('P3')),
      ],
      junctions: [junction('J', 2), junction('T', 3)],
      crossings: [],
      nodes: [],
      freeEnds: [],
    };
    const result = mergeTwoWayJunctions(network);
    expect(result.runs.map((r) => r.id)).toEqual(['amarilla', 'roja', 'r2', 'r3']);
    expect(result.junctions.map((j) => [j.id, !!j.elbow])).toEqual([['J', true], ['T', false]]);
  });
});

describe('withoutEnclosedLoops', () => {
  const p = (x: number, y: number) => ({ x, y });
  const run = (id: string, points: { x: number; y: number }[], start: PipeRun['start'], end: PipeRun['end']): PipeRun => ({
    id,
    arrowIds: [id],
    segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
    start,
    end,
    color: '#ff0000',
    strokeWidth: 1,
    activeId: null,
    flowConsistent: true,
  });
  const at = (equipmentId: string) => ({ kind: 'equipment' as const, connection: { equipmentId } as never });
  // Pozo con su salida: caja alargada de 150 × 40
  const rectOf = (id: string) => (id === 'POZO' ? { x: 0, y: 0, width: 150, height: 40 } : null);
  const base = { junctions: [], freeEnds: [] };

  it('quita la tubería que empieza y termina en el mismo equipo sin salir de su caja', () => {
    const network: PipeNetwork = {
      ...base,
      runs: [run('dentro', [p(40, 30), p(150, 30)], at('POZO'), at('POZO')), run('flujo', [p(150, 20), p(300, 20)], at('POZO'), at('V1'))],
      crossings: [{ id: 'X', point: p(100, 30), runIds: ['dentro', 'flujo'], brokenRunId: null } as PipeCrossing],
      nodes: [{ id: 'N', point: p(0, 0), runIds: ['dentro', 'flujo'] }],
    };
    const result = withoutEnclosedLoops(network, rectOf);
    expect(result.runs.map((r) => r.id)).toEqual(['flujo']);
    expect(result.enclosed.map((r) => r.id)).toEqual(['dentro']);
    expect(result.crossings).toEqual([]);
    expect(result.nodes[0].runIds).toEqual(['flujo']);
  });

  it('conserva un lazo que sale del equipo y vuelve (una recirculación) y el de un equipo sin caja', () => {
    const network: PipeNetwork = {
      ...base,
      runs: [
        run('recirculacion', [p(150, 10), p(220, 10), p(220, 30), p(150, 30)], at('POZO'), at('POZO')),
        run('sin-caja', [p(0, 0), p(1, 0)], at('OTRO'), at('OTRO')),
      ],
      crossings: [],
      nodes: [],
    };
    const result = withoutEnclosedLoops(network, rectOf);
    expect(result.runs.map((r) => r.id)).toEqual(['recirculacion', 'sin-caja']);
    expect(result.enclosed).toEqual([]);
  });
});

describe('diagram-pipe-network: color de una tubería de varias líneas', () => {
  it('dos líneas seguidas de distinto color forman una tubería con el color de la más larga', () => {
    const stub = { ...arrow('salida', [{ x: 0, y: 0 }, { x: 20, y: 0 }], false), color: '#ffff00' };
    const line = { ...arrow('linea', [{ x: 20, y: 0 }, { x: 300, y: 0 }], false), color: '#ff0000' };
    const { runs } = network([stub, line]);
    expect(runs.map((r) => [r.arrowIds, r.color])).toEqual([[['salida', 'linea'], '#ff0000']]);
  });
});
