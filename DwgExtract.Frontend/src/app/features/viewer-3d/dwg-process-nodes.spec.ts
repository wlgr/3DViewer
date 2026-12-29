import { PipeNetwork, PipeRun } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { describeRunEnds, NODE_SIZE_FACTOR, nodeDetails, placeNodes, RunDescriber } from './dwg-process-nodes';
import { nodeName } from './dwg-scene-adapter';

const run = (id: string, points: DiagramPoint[], start: PipeRun['start'], end: PipeRun['end'], strokeWidth = 4): PipeRun => ({
  id,
  arrowIds: [`L${id}`],
  segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
  start,
  end,
  color: '#000000',
  strokeWidth,
  activeId: null,
  flowConsistent: true,
});
const atNode = (nodeId: string) => ({ kind: 'node' as const, nodeId });

// Troncal vertical que pasa por N (dos tramos) y un ramal que llega por la derecha
const network: Pick<PipeNetwork, 'runs' | 'nodes'> = {
  runs: [
    run('arriba', [{ x: 100, y: 0 }, { x: 100, y: 100 }], atNode('M'), atNode('N')),
    run('abajo', [{ x: 100, y: 100 }, { x: 100, y: 200 }], atNode('N'), { kind: 'free' }),
    run('ramal', [{ x: 200, y: 100 }, { x: 100, y: 100 }], { kind: 'equipment', connection: { equipmentId: 'P1' } as never }, atNode('N'), 8),
  ],
  nodes: [
    { id: 'N', point: { x: 100, y: 100 }, runIds: ['arriba', 'abajo', 'ramal'] },
    { id: 'M', point: { x: 100, y: 0 }, runIds: ['arriba'] },
  ],
};
const options = { pxToMeters: 0.05, height: 0.45, diameterOf: (s: number) => s * 0.05, modelAxis: { x: 1, z: 0 }, modelSize: { x: 0.5, y: 0.4, z: 0.5 } };

describe('dwg-process-nodes', () => {
  it('el nodo va sobre el eje de la tubería, girado con la línea que pasa y del tamaño del tubo más grueso', () => {
    const [placement] = placeNodes([{ id: 'N', name: '12-3.04', point: { x: 100, y: 100 } }], network, options);
    expect(placement.position).toEqual({ x: 5, y: 0.45, z: 5 });
    // La troncal va en z: el eje x del modelo gira 90°
    expect(Math.abs(Math.cos(placement.rotationY))).toBeCloseTo(0, 6);
    // El ramal (grosor 8 → 0.4 m) es el más grueso: el doble del diámetro de referencia
    expect(placement.scale).toBeCloseTo(NODE_SIZE_FACTOR * 2, 6);
  });

  it('la ficha del nodo lista sus tuberías con lo que hay en su otro extremo', () => {
    const describe: RunDescriber = {
      entityIdsOf: (id) => [id],
      entityName: (id) => `Línea ${id}`,
      nodeName: (id) => (id === 'M' ? '12-3.03' : id),
      equipmentName: () => 'Bomba P1',
    };
    expect(nodeDetails('N', '12-3.04', network, describe).pipes.map((p) => [p.name, p.other])).toEqual([
      ['Línea arriba', 'Nodo 12-3.03'],
      ['Línea abajo', 'Extremo libre'],
      ['Línea ramal', 'Bomba P1'],
    ]);
    expect(describeRunEnds(network.runs[0], network, describe)).toEqual(['Nodo 12-3.03', 'Nodo N']);
  });

  it('un extremo en una unión nombra las otras tuberías que llegan a ella', () => {
    const atJ = (junctionId: string) => ({ kind: 'junction' as const, junctionId });
    const p = (x: number, y: number) => ({ x, y });
    // Te en J: la tubería propia, la troncal partida en dos tramos con el mismo segmento y un ramal sin rótulo
    const tee = {
      runs: [
        run('propia', [p(0, 0), p(10, 0)], { kind: 'free' }, atJ('J')),
        run('troncal-a', [p(10, -10), p(10, 0)], { kind: 'free' }, atJ('J')),
        run('troncal-b', [p(10, 0), p(10, 10)], atJ('J'), atJ('K')),
        run('ramal', [p(10, 0), p(20, 0)], atJ('J'), { kind: 'free' }),
        run('lejos', [p(10, 10), p(30, 10)], atJ('K'), { kind: 'free' }),
      ],
    };
    const segments: Record<string, string> = { propia: 'LF-LY-218-4"', 'troncal-a': '20-2.03.01', 'troncal-b': '20-2.03.01' };
    const describe: RunDescriber = {
      entityIdsOf: (id) => [id],
      entityName: (id) => `02-1 · ${id}`,
      segmentOf: (id) => segments[id] ?? null,
      sizeOf: (id) => (id.startsWith('troncal') ? '3"' : null),
      nodeName: (id) => id,
      equipmentName: () => 'Pozo',
    };
    expect(describeRunEnds(tee.runs[0], tee, describe)).toEqual(['Extremo libre', 'Unión con 20-2.03.01 · 3" (2 tramos) y 02-1 · ramal']);
    // Del otro lado de la troncal, una sola tubería
    expect(describeRunEnds(tee.runs[2], tee, describe)[1]).toBe('Unión con 02-1 · lejos');
    // Una unión a la que no llega ninguna otra (quedó sola)
    expect(describeRunEnds(run('sola', [p(0, 0), p(1, 0)], atJ('Z'), { kind: 'free' }), tee, describe)[0]).toBe('Unión');
  });

  it('el nombre del nodo sale de su atributo cuando no tiene tag', () => {
    expect(nodeName({ id: 'h1', tag: null, symbol: 'NODO', attributes: { OTRO: 'x', NODO: '12-3.04A' } })).toBe('12-3.04A');
    expect(nodeName({ id: 'h1', tag: null, symbol: 'NODO', attributes: {} })).toBe('NODO');
  });
});
