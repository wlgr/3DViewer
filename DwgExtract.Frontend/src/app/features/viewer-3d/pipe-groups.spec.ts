import { PipeNetwork, PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { isValveFigure, theoreticalPipes } from './pipe-groups';

const run = (id: string, start: PipeRunEnd, end: PipeRunEnd): PipeRun => ({
  id,
  arrowIds: [id],
  segments: [{ type: 'line', from: { x: 0, y: 0 }, to: { x: 1, y: 0 } }],
  start,
  end,
  color: '#ff0000',
  strokeWidth: 4,
  activeId: null,
  flowConsistent: true,
});
const eq = (equipmentId: string): PipeRunEnd => ({ kind: 'equipment', connection: { equipmentId } as never });
const atJ = (junctionId: string): PipeRunEnd => ({ kind: 'junction', junctionId });
const atNode = (nodeId: string): PipeRunEnd => ({ kind: 'node', nodeId });

describe('theoreticalPipes', () => {
  // Pozo → a → válvula V1 → b → codo de dos colores E → c → te T (con d y e) ; e → nodo N → f
  const network: Pick<PipeNetwork, 'runs' | 'junctions'> = {
    runs: [
      run('a', eq('POZO'), eq('V1')),
      run('b', eq('V1'), atJ('E')),
      run('c', atJ('E'), atJ('T')),
      run('d', atJ('T'), eq('TANQUE')),
      run('e', atJ('T'), atNode('N')),
      run('f', atNode('N'), eq('V2')),
    ],
    junctions: [
      { id: 'E', point: { x: 0, y: 0 }, degree: 2, confidence: 'attached', elbow: true },
      { id: 'T', point: { x: 0, y: 0 }, degree: 3, confidence: 'attached' },
    ],
  };
  const valves = new Set(['V1', 'V2']);
  const groups = theoreticalPipes(network, (id) => valves.has(id));

  it('sigue a través de las válvulas y de los codos, y se corta en tes, nodos y equipos de proceso', () => {
    expect(groups.runsOf.get('a')!.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(['d', 'e', 'f'].map((id) => groups.groupOf.get(id))).toEqual(['d', 'e', 'f']);
  });

  it('los extremos de la tubería teórica son los de afuera (el pozo y la te)', () => {
    expect(groups.endsOf.get('a')!.map((e) => e.end)).toEqual([eq('POZO'), atJ('T')]);
  });

  it('una válvula con una sola tubería (al final de la línea) no une nada', () => {
    expect(groups.endsOf.get('f')!.map((e) => e.end)).toEqual([atNode('N'), eq('V2')]);
  });

  it('reconoce las figuras de válvula del catálogo', () => {
    expect(['valvula', 'valvula2', 'valvula circular', 'valvulacorte'].every(isValveFigure)).toBe(true);
    expect([null, 'pozo', 'bomba'].some(isValveFigure)).toBe(false);
  });
});
