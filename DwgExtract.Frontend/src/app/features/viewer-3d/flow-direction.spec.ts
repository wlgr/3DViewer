import { PipeJunction, PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { FlowInput, inferFlow } from './flow-direction';
import { theoreticalPipes } from './pipe-groups';

const p = (x: number, y: number): DiagramPoint => ({ x, y });
const run = (id: string, points: DiagramPoint[], start: PipeRunEnd, end: PipeRunEnd): PipeRun => ({
  id,
  arrowIds: [id],
  segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
  start,
  end,
  color: '#ff0000',
  strokeWidth: 4,
  activeId: null,
  flowConsistent: true,
});
const eq = (equipmentId: string): PipeRunEnd => ({ kind: 'equipment', connection: { equipmentId } as never });
const atJ = (junctionId: string): PipeRunEnd => ({ kind: 'junction', junctionId });
const junction = (id: string): PipeJunction => ({ id, point: p(0, 0), degree: 3, confidence: 'attached' });

/**
 * Dos pozos (W1, W2) cuyas líneas de flujo entran a la troncal en las tes T1 y T2; la troncal sigue hasta SALIDA (un
 * equipo al final de la red). La línea de W2 se dibujó al revés (de la te al pozo).
 *   W1 ─a─ T1 ─c─ T2 ─d─ SALIDA
 *            │       │
 *   (troncal arriba) b (desde T1 hacia la izquierda, hasta TAPON) ; e: T2 → W2
 */
const runs = [
  run('a', [p(0, 10), p(10, 10)], eq('W1'), atJ('T1')),
  run('b', [p(10, 10), p(10, 0), p(0, 0)], atJ('T1'), eq('TAPON')),
  run('c', [p(10, 10), p(30, 10)], atJ('T1'), atJ('T2')),
  run('d', [p(30, 10), p(50, 10)], atJ('T2'), eq('SALIDA')),
  run('e', [p(30, 10), p(30, 30)], atJ('T2'), eq('W2')),
];
const network = { runs, junctions: [junction('T1'), junction('T2')] };
const groups = theoreticalPipes(network, () => false);
const base = (overrides: Partial<FlowInput> = {}): FlowInput => ({
  network,
  groups,
  arrows: [],
  equipmentFlow: new Map(),
  directedRunIds: new Set(),
  roleOf: (id) => (id.startsWith('W') ? 'source' : null),
  ...overrides,
});
/** De dónde a dónde va cada tubería (por los nombres de sus extremos). */
const fromTo = (flows: ReturnType<typeof inferFlow>, id: string) => {
  const flow = flows.get(id);
  if (!flow) return null;
  const name = (end: PipeRunEnd) => (end.kind === 'equipment' ? end.connection.equipmentId : end.kind === 'junction' ? end.junctionId : '?');
  const [first, second] = groups.endsOf.get(id)!.map((e) => name(e.end));
  return flow.forward ? `${first}→${second}` : `${second}→${first}`;
};

describe('inferFlow', () => {
  it('sin pistas del plano, deduce por la red: los pozos son el origen y el extremo que no es pozo, el destino', () => {
    const flows = inferFlow(base());
    expect(fromTo(flows, 'a')).toBe('W1→T1');
    expect(fromTo(flows, 'e')).toBe('W2→T2');
    expect(flows.get('a')!.reason).toEqual({ kind: 'network', sources: ['W1'] });
    // Con TAPON y SALIDA como destinos, la troncal tiene destinos de los dos lados: va hacia el más cercano
    expect(fromTo(flows, 'b')).toBe('T1→TAPON');
    expect(fromTo(flows, 'd')).toBe('T2→SALIDA');
    expect(flows.get('d')!.reason).toEqual({ kind: 'outlet', outlet: 'equipment:SALIDA' });
  });

  it('una flecha del plano fija el sentido y el balance en las tes completa el resto', () => {
    // Flecha sobre b apuntando hacia T1 (b corre de T1 a TAPON): TAPON alimenta la troncal
    const flows = inferFlow(base({ arrows: [{ tip: p(5, 0.2), direction: p(1, 0), length: 2 }] }));
    expect(fromTo(flows, 'b')).toBe('TAPON→T1');
    expect(flows.get('b')!.reason).toEqual({ kind: 'arrow' });
    // En T1 entran a y b: c sale hacia T2, y de ahí a SALIDA
    expect(fromTo(flows, 'c')).toBe('T1→T2');
    expect(fromTo(flows, 'd')).toBe('T2→SALIDA');
  });

  it('una flecha que contradice la deducción manda, y la otra salida de la te sigue saliendo', () => {
    // Las dos salidas a la misma distancia de T; la flecha dice que S1 alimenta la te
    const tee = [
      run('w', [p(0, 0), p(10, 0)], eq('W1'), atJ('T')),
      run('l', [p(10, 0), p(10, -10)], atJ('T'), eq('S1')),
      run('r', [p(10, 0), p(10, 10)], atJ('T'), eq('S2')),
    ];
    const net = { runs: tee, junctions: [junction('T')] };
    const g = theoreticalPipes(net, () => false);
    // Flecha sobre l hacia T (S1 alimenta la te): en T entran w y l, así que r sale
    const flows = inferFlow({ ...base(), network: net, groups: g, arrows: [{ tip: p(10, -4), direction: p(0, 1), length: 2 }] });
    expect(flows.get('l')).toEqual({ forward: false, reason: { kind: 'arrow' } });
    expect(flows.get('r')!.forward).toBe(true);
  });

  it('una válvula check marca el sentido de su tubería', () => {
    // CHECK al final de d, con su flecha hacia +x (hacia afuera de la troncal)
    const withCheck = runs.map((r) => (r.id === 'd' ? { ...r, end: eq('CHECK') } : r));
    const net = { runs: withCheck, junctions: network.junctions };
    const g = theoreticalPipes(net, () => false);
    const flows = inferFlow({ ...base(), network: net, groups: g, equipmentFlow: new Map([['CHECK', p(1, 0)]]) });
    expect(flows.get('d')).toEqual({ forward: true, reason: { kind: 'check', equipmentId: 'CHECK' } });
  });

  it('pistas del plano contradictorias dejan la tubería sin sentido; los datos de Plant mandan sobre la deducción', () => {
    const contradicting = inferFlow(base({ arrows: [{ tip: p(20, 10.2), direction: p(1, 0), length: 2 }, { tip: p(15, 10.2), direction: p(-1, 0), length: 2 }] }));
    expect(contradicting.has('c')).toBe(false);
    // Plant dice que a va de T1 a W1 (al revés de la deducción): manda Plant
    const reversed = runs.map((r) => (r.id === 'a' ? { ...r, segments: [{ type: 'line' as const, from: p(10, 10), to: p(0, 10) }], start: atJ('T1'), end: eq('W1') } : r));
    const net = { runs: reversed, junctions: network.junctions };
    const flows = inferFlow({ ...base(), network: net, groups: theoreticalPipes(net, () => false), directedRunIds: new Set(['a']) });
    expect(flows.get('a')!.reason).toEqual({ kind: 'plant' });
  });

  it('una válvula en un extremo no es destino: el fluido va hacia la salida real', () => {
    // TAPON es una válvula (neutra): el único destino es SALIDA, así que b va hacia T1 (TAPON → T1 sería ciego; queda
    // sin sentido) y la troncal c, d sale hacia SALIDA
    const flows = inferFlow(base({ roleOf: (id) => (id.startsWith('W') ? 'source' : id === 'TAPON' ? 'neutral' : null) }));
    expect(fromTo(flows, 'c')).toBe('T1→T2');
    expect(fromTo(flows, 'd')).toBe('T2→SALIDA');
    expect(flows.get('c')!.reason).toEqual({ kind: 'network', sources: ['W1'] });
  });

  it('una válvula cerrada corta el paso: cada lado se resuelve por separado', () => {
    // d termina en una válvula cerrada: la red ya no tiene salida por ese lado; la salida es TAPON
    const flows = inferFlow(base({ roleOf: (id) => (id.startsWith('W') ? 'source' : id === 'SALIDA' ? 'closed' : null) }));
    expect(fromTo(flows, 'c')).toBe('T2→T1');
    expect(fromTo(flows, 'b')).toBe('T1→TAPON');
    expect(flows.has('d')).toBe(false);
  });

  it('en un anillo, el fluido va hacia la salida más cercana por el largo de las tuberías', () => {
    // Anillo T1 ─x─ T2 ─y─ T3 ─z─ T1 con la salida OUT colgando de T3, y un pozo en T1
    const ring = [
      run('w', [p(0, 0), p(1, 0)], eq('W1'), atJ('T1')),
      run('x', [p(1, 0), p(11, 0)], atJ('T1'), atJ('T2')),
      run('y', [p(11, 0), p(11, 10)], atJ('T2'), atJ('T3')),
      run('z', [p(11, 10), p(1, 0)], atJ('T3'), atJ('T1')),
      run('o', [p(11, 10), p(20, 10)], atJ('T3'), eq('OUT')),
    ];
    const net = { runs: ring, junctions: ['T1', 'T2', 'T3'].map(junction) };
    const g = theoreticalPipes(net, () => false);
    const flows = inferFlow({ ...base(), network: net, groups: g });
    const dir = (id: string) => (g.endsOf.get(id)![0].end === ring.find((r) => r.id === id)!.start) === flows.get(id)?.forward;
    // x: T1 (más lejos de OUT) → T2; y: T2 → T3; z (diagonal, más corta): T1 → T3
    expect(['x', 'y', 'z', 'o'].map(dir)).toEqual([true, true, false, true]);
    expect(flows.get('x')!.reason).toEqual({ kind: 'outlet', outlet: 'equipment:OUT' });
  });

  it('un pozo neutro (abandonado) no es origen ni destino', () => {
    const flows = inferFlow(base({ roleOf: (id) => (id === 'W1' ? 'source' : id === 'W2' ? 'neutral' : null) }));
    expect(flows.has('e')).toBe(false);
  });
});
