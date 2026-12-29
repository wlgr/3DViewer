import { PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import type { GroupFlow } from './flow-direction';
import { flowlineRows, traceFlow } from './flow-trace';
import { flowlinesCsv } from './node-dialog';

describe('flowlinesCsv', () => {
  it('separa por ";" y entrecomilla los valores con comillas (p. ej. diámetros en pulgadas)', () => {
    expect(flowlinesCsv([{ segment: '20-2.02.18', flowline: 'LF-LY-097', well: 'LY-097' }, { segment: 'A;B', flowline: '4"', well: 'X' }])).toBe(
      'Segmento;Línea de flujo;Pozo\r\n20-2.02.18;LF-LY-097;LY-097\r\n"A;B";"4""";X',
    );
  });
});

const eq = (equipmentId: string): PipeRunEnd => ({ kind: 'equipment', connection: { equipmentId } as never });
const atJ = (junctionId: string): PipeRunEnd => ({ kind: 'junction', junctionId });
const atNode = (nodeId: string): PipeRunEnd => ({ kind: 'node', nodeId });

/**
 * W1 ─a→ T ─c→ N ─d→ T2 ─e→ SALIDA        (V: válvula cerrada colgando de T2 por f, sin sentido)
 * W2 ─b→ T                                 (g: N ─ X sin sentido conocido)
 */
const ends = new Map<string, { runId: string; end: PipeRunEnd }[]>([
  ['a', [{ runId: 'a', end: eq('W1') }, { runId: 'a', end: atJ('T') }]],
  ['b', [{ runId: 'b', end: atJ('T') }, { runId: 'b', end: eq('W2') }]],
  ['c', [{ runId: 'c', end: atJ('T') }, { runId: 'c', end: atNode('N') }]],
  ['d', [{ runId: 'd', end: atNode('N') }, { runId: 'd', end: atJ('T2') }]],
  ['e', [{ runId: 'e', end: atJ('T2') }, { runId: 'e', end: eq('SALIDA') }]],
  ['f', [{ runId: 'f', end: atJ('T2') }, { runId: 'f', end: eq('V') }]],
  ['g', [{ runId: 'g', end: atNode('N') }, { runId: 'g', end: eq('X') }]],
]);
const flow = (forward: boolean): GroupFlow => ({ forward, reason: { kind: 'network', sources: [] } });
// b está dibujada al revés (de T a W2): su sentido es "hacia atrás"
const flows = new Map([['a', flow(true)], ['b', flow(false)], ['c', flow(true)], ['d', flow(true)], ['e', flow(true)]]);

describe('traceFlow', () => {
  it('aguas arriba de un nodo: las tuberías y los pozos que lo alimentan, de lo más cercano a lo más lejano', () => {
    const up = traceFlow({ endsOf: ends }, flows, 'node:N', 'up');
    expect(up.pipes).toEqual(['c', 'a', 'b']);
    expect(up.points).toEqual(['junction:T', 'equipment:W1', 'equipment:W2']);
    expect(up.ends).toEqual(['equipment:W1', 'equipment:W2']);
    // g (en N) no tiene sentido: es borde
    expect(up.unknownBorder).toBe(1);
  });

  it('aguas abajo de un nodo: hasta la salida; las tuberías sin sentido quedan en el borde', () => {
    const down = traceFlow({ endsOf: ends }, flows, 'node:N', 'down');
    expect(down.pipes).toEqual(['d', 'e']);
    expect(down.ends).toEqual(['equipment:SALIDA']);
    expect(down.unknownBorder).toBe(2); // g en N y f en T2
  });

  it('líneas de flujo: la tubería que sale de cada pozo y el tramo donde desemboca', () => {
    // a y b (de W1 y W2) se juntan en T y desembocan en c; h (de W3) llega directo al nodo N
    const withNodeFlowline = new Map(ends).set('h', [
      { runId: 'h', end: eq('W3') },
      { runId: 'h', end: atNode('N') },
    ]);
    const allFlows = new Map(flows).set('h', flow(true));
    const rows = flowlineRows({ endsOf: withNodeFlowline }, allFlows, ['c', 'a', 'b', 'h'], (id) => id.startsWith('W'));
    expect(rows).toEqual([
      { flowline: 'a', wellId: 'W1', segment: 'c', intoNode: null },
      { flowline: 'b', wellId: 'W2', segment: 'c', intoNode: null },
      { flowline: 'h', wellId: 'W3', segment: null, intoNode: 'node:N' },
    ]);
  });

  it('sin sentido conocido, una tubería con un pozo en un extremo también es línea de flujo', () => {
    const rows = flowlineRows({ endsOf: ends }, new Map(), ['a'], (id) => id.startsWith('W'));
    // En T quedan dos tramos que no son líneas de flujo (c) y b ya lo es: el único tramo es c
    expect(rows).toEqual([{ flowline: 'a', wellId: 'W1', segment: 'c', intoNode: null }]);
  });

  it('no sigue más allá de un punto bloqueado (una válvula cerrada)', () => {
    const down = traceFlow({ endsOf: ends }, flows, 'node:N', 'down', (point) => point === 'junction:T2');
    expect(down.pipes).toEqual(['d']);
    expect(down.ends).toEqual(['junction:T2']);
  });
});
