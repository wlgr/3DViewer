import { entityIdsOfRun, nextSelection } from './selection-cycle';

describe('selection-cycle', () => {
  const pipe = { kind: 'pipe' as const, id: 'run-1' };
  const valve = { kind: 'equipment' as const, id: '6997' };

  it('el primer clic selecciona sin abrir el dialog', () => {
    expect(nextSelection(null, pipe)).toEqual({ selection: pipe, openDialog: false });
  });

  it('el segundo clic sobre lo mismo abre el dialog y mantiene la selección', () => {
    expect(nextSelection(pipe, { ...pipe })).toEqual({ selection: pipe, openDialog: true });
  });

  it('un clic sobre otra cosa cambia la selección (mismo id, otro tipo, también)', () => {
    expect(nextSelection(pipe, valve)).toEqual({ selection: valve, openDialog: false });
    expect(nextSelection({ kind: 'pipe', id: '6997' }, valve)).toEqual({ selection: valve, openDialog: false });
  });

  it('un clic en el vacío quita la selección', () => {
    expect(nextSelection(pipe, null)).toEqual({ selection: null, openDialog: false });
  });

  it('una tubería 3D se traduce a las entidades del DWG que la forman', () => {
    const lines = new Set(['5665', '5666.1']);
    expect(entityIdsOfRun(['698C#1', '698C#2', '6991', 'L5665', 'L5666.1#1#2'], lines)).toEqual(['698C', '6991', '5665', '5666.1']);
    // Un handle que empieza por L pero no es una línea suelta se conserva
    expect(entityIdsOfRun(['LA1'], lines)).toEqual(['LA1']);
  });
});
