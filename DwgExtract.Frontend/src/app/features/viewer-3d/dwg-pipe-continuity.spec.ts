import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { attachToNozzles, bridgeThroughVoid, clipSegment, closeSmallGaps, ComponentBox, cutAtSolids, cutPolyline, NozzleBox, PipePolyline, reachSolids, splitAtNodes, withoutOverlappedPipes } from './dwg-pipe-continuity';

const p = (x: number, y: number): DiagramPoint => ({ x, y });
const pipe = (id: string, ...points: DiagramPoint[]): PipePolyline => ({ id, points, color: '#000000' });
const box = (id: string, x: number, y: number, width: number, height: number): ComponentBox => ({ id, rect: { x, y, width, height } });

describe('closeSmallGaps', () => {
  it('prolonga un extremo hasta la tubería que tiene delante (te)', () => {
    const out = closeSmallGaps([pipe('A', p(0, 0), p(100, 0)), pipe('B', p(50, 50), p(50, 8))], [], 2, 10);
    expect(out[1].points).toEqual([p(50, 50), p(50, 0)]);
    expect(out[0].points).toEqual([p(0, 0), p(100, 0)]);
  });

  it('dos extremos enfrentados quedan unidos con un solo tramo', () => {
    const out = closeSmallGaps([pipe('A', p(0, 0), p(40, 0)), pipe('B', p(46, 0), p(100, 0))], [], 2, 10);
    expect(out[0].points).toEqual([p(0, 0), p(46, 0)]);
    expect(out[1].points).toEqual([p(46, 0), p(100, 0)]);
  });

  it('no une una tubería paralela que no tiene delante', () => {
    const input = [pipe('A', p(0, 0), p(100, 0)), pipe('B', p(0, 8), p(100, 8))];
    expect(closeSmallGaps(input, [], 2, 10).map((o) => o.points)).toEqual(input.map((o) => o.points));
  });

  it('no toca un hueco mayor que el máximo', () => {
    const out = closeSmallGaps([pipe('A', p(0, 0), p(40, 0)), pipe('B', p(60, 0), p(100, 0))], [], 2, 10);
    expect(out[0].points).toEqual([p(0, 0), p(40, 0)]);
  });

  it('no toca el extremo que llega a un componente', () => {
    const out = closeSmallGaps([pipe('A', p(0, 0), p(40, 0)), pipe('B', p(46, 0), p(100, 0))], [box('V', 38, -5, 4, 10)], 2, 10);
    expect(out[0].points).toEqual([p(0, 0), p(40, 0)]);
  });
});

describe('bridgeThroughVoid', () => {
  it('une dos tuberías enfrentadas a través de un componente omitido (reductor)', () => {
    // Reductor en x 40–60; las tuberías llegan a sus bordes
    const out = bridgeThroughVoid([pipe('A', p(0, 10), p(40, 10)), pipe('B', p(60, 10), p(100, 10))], [box('R', 40, 5, 20, 10)], [], 2);
    expect(out[0].points.at(-1)).toEqual(p(50, 10));
    expect(out[1].points[0]).toEqual(p(50, 10));
    // Prolongación recta: sin vértices de más
    expect(out[0].points).toEqual([p(0, 10), p(50, 10)]);
  });

  it('con un solo extremo, el tubo atraviesa el componente y sale 1 px', () => {
    const out = bridgeThroughVoid([pipe('A', p(0, 10), p(40, 10))], [box('N', 40, 5, 20, 10)], [], 2);
    expect(out[0].points).toEqual([p(0, 10), p(61, 10)]);
  });

  it('un extremo que termina sobre otra tubería dentro del componente (punto de empalme en la te) no se prolonga', () => {
    // Marcador de 6 × 6 centrado en la te (50, 0): la troncal pasa por él y el ramal del pozo termina en ella
    const input = [pipe('troncal', p(0, 0), p(100, 0)), pipe('ramal', p(50, 60), p(50, 0))];
    const out = bridgeThroughVoid(input, [box('PW', 47, -3, 6, 6)], [], 2);
    expect(out.map((o) => o.points)).toEqual(input.map((o) => o.points));
  });

  it('un extremo que se queda corto dentro del componente llega hasta la tubería que tiene delante, sin atravesarla', () => {
    const out = bridgeThroughVoid([pipe('troncal', p(0, 0), p(100, 0)), pipe('ramal', p(50, 60), p(50, 2))], [box('PW', 47, -3, 6, 6)], [], 2);
    expect(out[1].points).toEqual([p(50, 60), p(50, 0)]);
  });

  it('prolonga también el inicio de la tubería', () => {
    const out = bridgeThroughVoid([pipe('A', p(40, 10), p(100, 10))], [box('N', 20, 5, 20, 10)], [], 2);
    expect(out[0].points).toEqual([p(19, 10), p(100, 10)]);
  });

  it('tres extremos se juntan en el centro del componente (te)', () => {
    const out = bridgeThroughVoid(
      [pipe('A', p(0, 50), p(40, 50)), pipe('B', p(100, 50), p(60, 50)), pipe('C', p(50, 100), p(50, 60))],
      [box('T', 40, 40, 20, 20)],
      [],
      2,
    );
    for (const o of out) expect(o.points.at(-1)).toEqual(p(50, 50));
  });

  it('dos extremos en ángulo se juntan en el cruce de sus líneas (codo)', () => {
    const out = bridgeThroughVoid([pipe('A', p(0, 50), p(40, 50)), pipe('B', p(55, 100), p(55, 60))], [box('E', 40, 40, 20, 20)], [], 2);
    expect(out[0].points.at(-1)).toEqual(p(55, 50));
    expect(out[1].points.at(-1)).toEqual(p(55, 50));
  });

  it('no atraviesa un equipo grande: el tramo superaría el alcance máximo', () => {
    const input = [pipe('A', p(0, 50), p(40, 50)), pipe('B', p(200, 50), p(160, 50))];
    // Tanque de 120 px sin figura, alcance 30 px: las tuberías no se juntan en su centro
    expect(bridgeThroughVoid(input, [box('T', 40, 0, 120, 100)], [], 2, 30).map((o) => o.points)).toEqual(input.map((i) => i.points));
    // Una sola tubería tampoco lo cruza de lado a lado
    expect(bridgeThroughVoid([input[0]], [box('T', 40, 0, 120, 100)], [], 2, 30)[0].points).toEqual(input[0].points);
  });

  it('cruza cadenas de componentes vacíos', () => {
    const out = bridgeThroughVoid([pipe('A', p(0, 10), p(40, 10))], [box('R', 40, 5, 20, 10), box('F', 61, 5, 4, 10)], [], 2);
    expect(out[0].points.at(-1)).toEqual(p(66, 10));
  });

  it('no toca extremos que llegan a un componente con figura', () => {
    const input = [pipe('A', p(0, 10), p(40, 10))];
    // La válvula (sólida) es más pequeña que el equipo vacío que la contiene: gana la válvula
    const out = bridgeThroughVoid(input, [box('V', 0, 0, 200, 50)], [box('S', 38, 5, 10, 10)], 2);
    expect(out[0].points).toEqual(input[0].points);
  });
});

describe('splitAtNodes con un tramo corto', () => {
  it('el tramo con los dos extremos en el nodo llega a él por el más cercano al centro', () => {
    // Como V513 → nodo 20-2.09: el tramito va del borde de la válvula (dentro del margen del nodo) al centro del nodo
    const { pipes } = splitAtNodes([pipe('S', p(97.9, 0), p(100, 0))], [box('N', 98.3, -1.7, 3.4, 3.4)], 1);
    expect(pipes.map((x) => x.points)).toEqual([[p(97.9, 0), p(100, 0)]]);
  });
});

describe('reachSolids', () => {
  it('prolonga hasta el borde del equipo el extremo que queda a un paso de él', () => {
    // Como la tubería que corre sobre un pozo y termina justo encima de su cola
    const out = reachSolids([pipe('A', p(0, 0), p(50, 0))], [box('W', 45, 4, 10, 30)], 6);
    expect(out[0].points).toEqual([p(0, 0), p(50, 0), p(50, 4)]);
  });

  it('no mueve el extremo que ya toca otra tubería (una unión) ni el que está lejos o ya llega', () => {
    const tee = [pipe('A', p(0, 0), p(50, 0)), pipe('B', p(50, -20), p(50, 20))];
    expect(reachSolids(tee, [box('W', 45, 4, 10, 30)], 6)).toEqual(tee);
    const far = [pipe('A', p(0, 0), p(50, 0))];
    expect(reachSolids(far, [box('W', 45, 10, 10, 30)], 6)).toEqual(far);
    const touching = [pipe('A', p(0, 0), p(50, 5))];
    expect(reachSolids(touching, [box('W', 45, 4, 10, 30)], 6)).toEqual(touching);
  });
});

describe('cutAtSolids', () => {
  it('corta la tubería que atraviesa un equipo con figura', () => {
    const out = cutAtSolids([pipe('A', p(0, 10), p(100, 10))], [box('V', 40, 5, 20, 10)]);
    expect(out.map((o) => o.id)).toEqual(['A#1', 'A#2']);
    expect(out[0].points).toEqual([p(0, 10), p(40, 10)]);
    expect(out[1].points).toEqual([p(60, 10), p(100, 10)]);
  });

  it('no corta la tubería que termina dentro del equipo', () => {
    const input = [pipe('A', p(0, 10), p(50, 10))];
    expect(cutAtSolids(input, [box('V', 40, 5, 20, 10)])).toEqual(input);
  });

  it('corta en varios equipos y conserva los codos', () => {
    const out = cutAtSolids([pipe('A', p(0, 10), p(100, 10), p(100, 100))], [box('V1', 40, 5, 10, 10), box('V2', 95, 40, 10, 10)]);
    expect(out.map((o) => o.points)).toEqual([
      [p(0, 10), p(40, 10)],
      [p(50, 10), p(100, 10), p(100, 40)],
      [p(100, 50), p(100, 100)],
    ]);
  });

  it('sin cortar las que pasan: la tubería que cruza el equipo sin terminar en él queda entera', () => {
    // Como la línea que roza el círculo de un pozo y sigue de largo
    const input = [pipe('A', p(0, 10), p(100, 10))];
    expect(cutAtSolids(input, [box('W', 40, 5, 20, 30)], { cutPassing: false })).toEqual(input);
  });

  it('sin cortar las que pasan: la que termina en el equipo sigue igual y la que queda dentro se descarta', () => {
    const ends = pipe('A', p(0, 10), p(50, 10));
    const out = cutAtSolids([ends, pipe('B', p(45, 8), p(45, 12))], [box('W', 40, 5, 20, 10)], { cutPassing: false });
    expect(out).toEqual([ends]);
  });

  it('descarta la tubería que queda entera dentro del equipo', () => {
    const out = cutAtSolids([pipe('A', p(45, 8), p(45, 12)), pipe('B', p(0, 10), p(30, 10))], [box('T', 40, 5, 20, 10)]);
    expect(out.map((o) => o.id)).toEqual(['B']);
  });

  it('una tubería que pasa por fuera queda igual', () => {
    expect(cutPolyline([p(0, 0), p(100, 0)], { x: 40, y: 5, width: 10, height: 10 })).toEqual([[p(0, 0), p(100, 0)]]);
  });
});

describe('clipSegment', () => {
  it('devuelve el tramo dentro del rectángulo', () => {
    expect(clipSegment(p(0, 5), p(100, 5), { x: 25, y: 0, width: 50, height: 10 })).toEqual([0.25, 0.75]);
    expect(clipSegment(p(0, 20), p(100, 20), { x: 25, y: 0, width: 50, height: 10 })).toBeNull();
  });
});

describe('attachToNozzles', () => {
  // Equipo con su borde derecho en x = 100; boquilla dibujada en (104, 50) que sale hacia +x
  const nozzle: NozzleBox = { id: 'N', ownerId: 'E', rect: { x: 100, y: 46, width: 8, height: 8 }, attach: p(100, 50), direction: p(1, 0) };

  it('lleva el extremo que llega de frente hasta el borde del equipo', () => {
    const [out] = attachToNozzles([pipe('A', p(150, 50), p(106, 50))], [nozzle], 2);
    expect(out.points).toEqual([p(150, 50), p(100, 50)]);
  });

  it('si llega de costado entra en L por el eje de la boquilla', () => {
    const [out] = attachToNozzles([pipe('A', p(105, 0), p(105, 47))], [nozzle], 2);
    expect(out.points).toEqual([p(105, 0), p(105, 50), p(100, 50)]);
  });

  it('varias tuberías en la misma boquilla terminan en el mismo punto (colector); las demás no cambian', () => {
    const out = attachToNozzles(
      [pipe('A', p(150, 50), p(106, 50)), pipe('B', p(106, 100), p(106, 53)), pipe('C', p(0, 0), p(50, 0))],
      [nozzle],
      2,
    );
    expect(out[0].points.at(-1)).toEqual(p(100, 50));
    expect(out[1].points.at(-1)).toEqual(p(100, 50));
    expect(out[2].points).toEqual([p(0, 0), p(50, 0)]);
  });

  it('también el inicio de la tubería', () => {
    const [out] = attachToNozzles([pipe('A', p(106, 50), p(150, 50))], [nozzle], 2);
    expect(out.points[0]).toEqual(p(100, 50));
  });
});

describe('splitAtNodes', () => {
  // Nodo de 20 × 20 px centrado en (50, 0)
  const node = box('N', 40, -10, 20, 20);

  it('la tubería que pasa por el nodo se parte en él: dos tuberías que terminan en su punto', () => {
    const { pipes, anchors } = splitAtNodes([pipe('A', p(0, 0), p(100, 0))], [node], 2);
    expect(anchors).toEqual([{ id: 'N', point: p(50, 0) }]);
    expect(pipes.map((o) => [o.id, o.points])).toEqual([
      ['A#1', [p(0, 0), p(50, 0)]],
      ['A#2', [p(50, 0), p(100, 0)]],
    ]);
  });

  it('el punto del nodo va sobre la tubería aunque el símbolo quede corrido', () => {
    const { anchors } = splitAtNodes([pipe('A', p(0, 4), p(100, 4))], [node], 2);
    expect(anchors[0].point).toEqual(p(50, 4));
  });

  it('la que termina en el borde del círculo llega hasta el punto del nodo (unión en el nodo, no cruce)', () => {
    const { pipes } = splitAtNodes([pipe('A', p(0, 0), p(100, 0)), pipe('B', p(50, -100), p(50, -11))], [node], 2);
    expect(pipes.find((o) => o.id === 'B')!.points).toEqual([p(50, -100), p(50, 0)]);
  });

  it('si llega de costado entra en L', () => {
    const { pipes } = splitAtNodes([pipe('A', p(0, 0), p(100, 0)), pipe('B', p(56, -100), p(56, -11))], [node], 2);
    expect(pipes.find((o) => o.id === 'B')!.points).toEqual([p(56, -100), p(56, 0), p(50, 0)]);
  });

  it('una línea que pasa por varios nodos queda en un tramo por cada par de nodos', () => {
    const { pipes } = splitAtNodes([pipe('A', p(0, 0), p(300, 0))], [box('N1', 90, -10, 20, 20), box('N2', 190, -10, 20, 20)], 2);
    expect(pipes.map((o) => o.points)).toEqual([
      [p(0, 0), p(100, 0)],
      [p(100, 0), p(200, 0)],
      [p(200, 0), p(300, 0)],
    ]);
  });

  it('sin tuberías el nodo queda en el centro de su símbolo', () => {
    expect(splitAtNodes([], [node], 2).anchors).toEqual([{ id: 'N', point: p(50, 0) }]);
  });
});

describe('withoutOverlappedPipes', () => {
  it('de dos líneas idénticas (también en sentido contrario) queda la primera', () => {
    const { pipes, coveredBy } = withoutOverlappedPipes([pipe('A', p(0, 0), p(0, 100)), pipe('B', p(0, 100), p(0, 0)), pipe('C', p(50, 0), p(50, 100))]);
    expect(pipes.map((o) => o.id)).toEqual(['A', 'C']);
    expect([...coveredBy]).toEqual([['B', 'A']]);
  });

  it('quita un trazo contenido en otra línea más larga, aunque esta tenga esquinas', () => {
    const { pipes, coveredBy } = withoutOverlappedPipes([pipe('corta', p(40, 0), p(100, 0)), pipe('larga', p(0, 0), p(100, 0), p(100, 80))]);
    expect(pipes.map((o) => o.id)).toEqual(['larga']);
    expect(coveredBy.get('corta')).toBe('larga');
  });

  it('dos líneas cuyos extremos se montan (salida amarilla del pozo y línea roja que sigue) quedan unidas extremo con extremo', () => {
    const yellow = { ...pipe('salida', p(0, 0), p(130, 0)), color: '#ffff00' };
    const red = { ...pipe('linea', p(300, 50), p(300, 0), p(70, 0)), color: '#ff0000' };
    const { pipes, coveredBy } = withoutOverlappedPipes([yellow, red]);
    // Se recorta la más larga (la roja) hasta donde termina la amarilla
    expect(pipes.map((o) => o.points)).toEqual([[p(0, 0), p(130, 0)], [p(300, 50), p(300, 0), p(130, 0)]]);
    expect(coveredBy.size).toBe(0);
  });

  it('conserva las que solo se tocan, se cruzan, corren paralelas o siguen en ángulo', () => {
    const input = [
      pipe('A', p(0, 0), p(100, 0)),
      pipe('ramal', p(50, 0), p(50, 60)),
      pipe('cruza', p(20, -30), p(20, 30)),
      pipe('paralela', p(0, 4), p(100, 4)),
      pipe('sigue', p(100, 0), p(160, 0)),
      pipe('en-angulo', p(100, 0), p(160, 30)),
    ];
    const { pipes, coveredBy } = withoutOverlappedPipes(input);
    expect(pipes).toEqual(input);
    expect(coveredBy.size).toBe(0);
  });

  it('un trazo de otro color dibujado sobre la línea no es una copia: se conserva', () => {
    const input = [pipe('punteada', p(0, 0), p(0, 300)), { ...pipe('roja', p(0, 140), p(0, 150)), color: '#ff0000' }];
    expect(withoutOverlappedPipes(input).pipes).toEqual(input);
  });

  it('con tres copias queda una sola y las otras dos apuntan a ella', () => {
    const { pipes, coveredBy } = withoutOverlappedPipes([pipe('A', p(0, 0), p(10, 0)), pipe('B', p(0, 0), p(10, 0)), pipe('C', p(0, 0), p(10, 0))]);
    expect(pipes.map((o) => o.id)).toEqual(['A']);
    expect([...coveredBy].sort()).toEqual([['B', 'A'], ['C', 'A']]);
  });
});
