import { PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { closureImpact, ClosureRole, closureReportRows } from './valve-closure';

const eq = (equipmentId: string): PipeRunEnd => ({ kind: 'equipment', connection: { equipmentId } as never });
const atJ = (junctionId: string): PipeRunEnd => ({ kind: 'junction', junctionId });
const run = (id: string, start: PipeRunEnd, end: PipeRunEnd) => ({ id, start, end });

const roles: Record<string, ClosureRole> = { W1: 'source', W2: 'source', W3: 'source', AB: 'neutral', V1: 'valve', V2: 'valve', V3: 'valve', VC: 'valve', VA: 'valve', VB: 'valve' };
const roleOf = (id: string): ClosureRole => roles[id] ?? null;

/**
 * W1 ─a─ V1 ─b─ T ─e─ V3 ─f─ SALIDA
 * W2 ─c─ V2 ─d─ T
 * AB ─g─ T                                (AB: pozo abandonado; VC: válvula ya cerrada en el plano, colgando de T por h)
 */
const tree = [
  run('a', eq('W1'), eq('V1')),
  run('b', eq('V1'), atJ('T')),
  run('c', eq('W2'), eq('V2')),
  run('d', eq('V2'), atJ('T')),
  run('e', atJ('T'), eq('V3')),
  run('f', eq('V3'), eq('SALIDA')),
  run('g', eq('AB'), atJ('T')),
  run('h', atJ('T'), eq('VC')),
];
const impact = (runs: typeof tree, closing: string[], closedBefore: string[] = ['VC']) =>
  closureImpact({ runs, roleOf, closedBefore: (id) => closedBefore.includes(id), closing: new Set(closing) });

describe('closureImpact', () => {
  it('sin cerrar nada no cambia nada', () => {
    expect(impact(tree, [])).toEqual({ isolatedWells: [], deadRuns: [], dryOutlets: [] });
  });

  it('cerrar la válvula de un pozo lo aísla y deja sin flujo solo su línea; la salida sigue recibiendo del otro', () => {
    expect(impact(tree, ['V1'])).toEqual({ isolatedWells: ['W1'], deadRuns: ['a', 'b'], dryOutlets: [] });
  });

  it('cerrar la válvula de la salida aísla todos los pozos y la salida deja de recibir', () => {
    const result = impact(tree, ['V3']);
    expect(result.isolatedWells.sort()).toEqual(['W1', 'W2']);
    // Los ramales ciegos (al pozo abandonado y a la válvula ya cerrada) no llevaban flujo: no cuentan
    expect(result.deadRuns.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(result.dryOutlets).toEqual(['SALIDA']);
  });

  it('una válvula que ya estaba cerrada en el plano no cambia nada al simular su cierre', () => {
    expect(impact(tree, ['VC'])).toEqual({ isolatedWells: [], deadRuns: [], dryOutlets: [] });
  });

  it('en un anillo, cerrar un lado no aísla el pozo (queda el otro camino); cerrar los dos sí', () => {
    // W3 ─p─ A ─q─ VA ─r─ B ─u─ SALIDA   y   A ─s─ VB ─t─ B
    const ring = [
      run('p', eq('W3'), atJ('A')),
      run('q', atJ('A'), eq('VA')),
      run('r', eq('VA'), atJ('B')),
      run('s', atJ('A'), eq('VB')),
      run('t', eq('VB'), atJ('B')),
      run('u', atJ('B'), eq('SALIDA')),
    ];
    const one = impact(ring, ['VA'], []);
    expect(one.isolatedWells).toEqual([]);
    // El lado cerrado queda como dos ramales ciegos
    expect(one.deadRuns.sort()).toEqual(['q', 'r']);
    const both = impact(ring, ['VA', 'VB'], []);
    expect(both.isolatedWells).toEqual(['W3']);
    expect(both.deadRuns.sort()).toEqual(['p', 'q', 'r', 's', 't', 'u']);
    expect(both.dryOutlets).toEqual(['SALIDA']);
  });
});

describe('closureReportRows', () => {
  it('una fila por válvula, pozo (con su línea de flujo), tubería y salida', () => {
    const rows = closureReportRows({
      valves: [{ id: 'V1', name: 'V824' }],
      wells: [{ id: 'W1', name: 'LY-242', flowline: { runId: 'r', name: 'LF-LY-242', entityIds: [] } }, { id: 'W2', name: 'LY-9', flowline: null }],
      pipes: [{ runId: 'r', name: 'LF-LY-242', entityIds: [] }],
      outlets: [{ id: 'S', name: 'Tanque' }],
    });
    expect(rows).toEqual([
      ['Válvula cerrada', 'V824', ''],
      ['Pozo sin salida', 'LY-242', 'LF-LY-242'],
      ['Pozo sin salida', 'LY-9', ''],
      ['Tubería sin flujo', 'LF-LY-242', ''],
      ['Salida que deja de recibir', 'Tanque', ''],
    ]);
  });
});
