import { ComponentGroupDto, DEFAULT_LINE_LABEL_TAGS, FigureAssignment, LayerInfo, LayerRole, LineDto, OMIT_FIGURE, OUTLINE_FIGURE, PipeDto } from '../../core/models/drawing.models';
import {
  assignedGroupCount,
  figureOf,
  overrideCount,
  pipeCount,
  sameAssignment,
  withGroupFigure,
  withLayerRole,
  withOverride,
  withImported,
  withOverrides,
  withoutGroupOverrides,
  withoutUnknownFigures,
  withSuggestedFigures,
  lineLabelTagsOf,
  withLineLabelTag,
  withDefaultLineLabelTags,
  normalizeTag,
  roleOfLine,
  roleOfLinetype,
  withLinetypeRole,
  closedGroupsOf,
  withClosedGroup,
} from './assignment-state';

const empty = (): FigureAssignment => ({ groups: {}, overrides: {}, layerRoles: { Process: 'pipe' } });
const valve = { id: 'A1', groupKey: 'symbol:PIP GATE VALVE' };
const group = { key: 'symbol:PIP GATE VALVE', componentIds: ['A1', 'A2'] } as ComponentGroupDto;

describe('assignment-state', () => {
  it('cuenta como tuberías las líneas abiertas de capas con rol de tubería o señal', () => {
    const line = (layer: string, closed = false, symbolOutline = false) => ({ layer, closed, symbolOutline }) as LineDto;
    const layer = (name: string, suggestedRole: LayerRole) => ({ name, suggestedRole }) as LayerInfo;
    const scene = {
      layers: [layer('Sugerida', 'pipe'), layer('Plana', 'line')],
      pipes: [{ layer: 'Process' } as PipeDto],
      lines: [line('Sugerida'), line('Sugerida', true), line('Sugerida', false, true), line('Plana'), line('Señal')],
    };
    expect(pipeCount(scene, { groups: {}, overrides: {}, layerRoles: { Process: 'pipe', Señal: 'signal' } })).toBe(3);
  });

  it('las líneas punteadas no son tubería salvo que se marque su tipo de línea', () => {
    const scene = {
      layers: [{ name: '0', suggestedRole: 'pipe' } as LayerInfo, { name: 'Plana', suggestedRole: 'line' } as LayerInfo],
      linetypes: [
        { name: 'HIDDEN', dashed: true, lineCount: 2, suggestedRole: 'line' as const },
        { name: 'DOTTED_PIPE', dashed: true, lineCount: 1, suggestedRole: 'line' as const },
      ],
    };
    const base: FigureAssignment = { groups: {}, overrides: {}, layerRoles: {} };
    // Como el empalme punteado de LY-121: capa de tuberías, tipo HIDDEN
    expect(roleOfLine(scene, base, { layer: '0', linetype: 'HIDDEN' })).toBe('line');
    expect(roleOfLine(scene, base, { layer: '0', linetype: null })).toBe('pipe');
    // Marcada como tubería, sigue a su capa (también si se escribe con otras mayúsculas)
    const marked = withLinetypeRole(base, 'hidden', 'pipe');
    expect(roleOfLinetype(scene, marked, 'HIDDEN')).toBe('pipe');
    expect(roleOfLine(scene, marked, { layer: '0', linetype: 'HIDDEN' })).toBe('pipe');
    expect(roleOfLine(scene, marked, { layer: 'Plana', linetype: 'HIDDEN' })).toBe('line');
    // Una escena sin la lista de tipos (anterior) no cambia nada
    expect(roleOfLine({ layers: scene.layers }, base, { layer: '0', linetype: 'HIDDEN' })).toBe('pipe');
    expect(pipeCount({ ...scene, pipes: [], lines: [{ layer: '0', closed: false, linetype: 'HIDDEN' } as LineDto, { layer: '0', closed: false } as LineDto] }, base)).toBe(1);
  });

  it('la excepción del elemento tiene prioridad sobre la figura del grupo', () => {
    let a = withGroupFigure(empty(), valve.groupKey, 'valvula');
    expect(figureOf(valve, a)).toBe('valvula');
    a = withOverride(a, valve, 'valvulacorte');
    expect(figureOf(valve, a)).toBe('valvulacorte');
    expect(figureOf({ id: 'A2', groupKey: valve.groupKey }, a)).toBe('valvula');
    expect(overrideCount(group, a)).toBe(1);
  });

  it('una excepción igual a la figura del grupo no se guarda', () => {
    const a = withOverride(withGroupFigure(empty(), valve.groupKey, 'valvula'), valve, 'valvula');
    expect(a.overrides).toEqual({});
  });

  it('quitar la figura del grupo deja el grupo sin asignar', () => {
    const a = withGroupFigure(withGroupFigure(empty(), valve.groupKey, 'valvula'), valve.groupKey, null);
    expect(figureOf(valve, a)).toBeNull();
    expect(assignedGroupCount([group], a)).toBe(0);
  });

  it('asigna la misma excepción a varios elementos y las quita todas juntas', () => {
    const a2 = { id: 'A2', groupKey: valve.groupKey };
    let a = withGroupFigure(empty(), valve.groupKey, 'valvula');
    a = withOverrides(a, [valve, a2], 'valvulacorte');
    expect(a.overrides).toEqual({ A1: 'valvulacorte', A2: 'valvulacorte' });
    // Elegir la figura del grupo para la selección equivale a quitar las excepciones
    expect(withOverrides(a, [valve], 'valvula').overrides).toEqual({ A2: 'valvulacorte' });
    expect(withoutGroupOverrides(a, group).overrides).toEqual({});
  });

  it('no muta la asignación original', () => {
    const original = empty();
    withLayerRole(withGroupFigure(original, 'x', 'tanque'), 'Process', 'line');
    expect(original).toEqual(empty());
  });

  it('compara asignaciones por contenido', () => {
    const a = withGroupFigure(empty(), 'x', 'tanque');
    const b = withGroupFigure(empty(), 'x', 'tanque');
    expect(sameAssignment(a, b)).toBe(true);
    expect(sameAssignment(a, withLayerRole(b, 'Process', 'hidden'))).toBe(false);
  });

  it('lo importado gana sobre lo actual y conserva lo que el archivo no trae', () => {
    const current: FigureAssignment = {
      groups: { [valve.groupKey]: 'valvula', 'symbol:TANQUE': 'tanque' },
      overrides: { A2: 'valvulacorte' },
      layerRoles: { Process: 'pipe', Notas: 'line' },
    };
    const imported: FigureAssignment = {
      groups: { [valve.groupKey]: 'valvulacorte' },
      overrides: {},
      layerRoles: { Notas: 'hidden' },
    };
    const a = withImported(current, imported, [valve, { id: 'A2', groupKey: valve.groupKey }]);
    expect(a.groups).toEqual({ [valve.groupKey]: 'valvulacorte', 'symbol:TANQUE': 'tanque' });
    expect(a.overrides).toEqual({}); // A2 quedó igual a la nueva figura del grupo: ya no es excepción
    expect(a.layerRoles).toEqual({ Process: 'pipe', Notas: 'hidden' });
  });

  it('quita las figuras que no están en el catálogo pero conserva las especiales', () => {
    const a: FigureAssignment = {
      groups: { g1: 'valvula', g2: 'borrada', g3: OUTLINE_FIGURE },
      overrides: { A1: OMIT_FIGURE, A2: 'borrada' },
      layerRoles: {},
    };
    const { assignment, removed } = withoutUnknownFigures(a, new Set(['valvula']));
    expect(removed).toBe(2);
    expect(assignment.groups).toEqual({ g1: 'valvula', g3: OUTLINE_FIGURE });
    expect(assignment.overrides).toEqual({ A1: OMIT_FIGURE });
  });
});

describe('withSuggestedFigures', () => {
  const groups = [{ key: 'symbol:NODO', label: 'NODO' }, { key: 'block:Nodos', label: 'Nodos' }, { key: 'symbol:VALVULA', label: 'VALVULA' }] as ComponentGroupDto[];

  it('propone la figura Nodo a los bloques llamados NODO que no tienen figura', () => {
    const result = withSuggestedFigures({ groups }, empty());
    expect(result.groups).toEqual({ 'symbol:NODO': 'node', 'block:Nodos': 'node' });
  });

  it('propone la figura de cada tipo de equipo de un plano de planta; sin figura parecida lo deja pendiente', () => {
    const plan = ['Tanque (ATK)', 'Separador (ASEP)', 'Tratador (AET)', 'Filtro (AF)', 'AX'].map((name) => ({ key: `symbol:Planta - ${name}`, label: name })) as ComponentGroupDto[];
    expect(withSuggestedFigures({ groups: plan }, empty()).groups).toEqual({ 'symbol:Planta - Tanque (ATK)': 'tanque', 'symbol:Planta - Separador (ASEP)': 'vasija', 'symbol:Planta - Tratador (AET)': 'tratador' });
  });

  it('no cambia lo que el usuario ya eligió (tampoco "Silueta" u "Omitir")', () => {
    const chosen = { ...empty(), groups: { 'symbol:NODO': OUTLINE_FIGURE, 'block:Nodos': 'valvula' } };
    expect(withSuggestedFigures({ groups }, chosen)).toBe(chosen);
  });
});

describe('atributos de rótulo de línea', () => {
  it('sin elegir se usan los de por defecto; marcar uno guarda la lista completa', () => {
    expect(lineLabelTagsOf(empty())).toBe(DEFAULT_LINE_LABEL_TAGS);
    const next = withLineLabelTag(empty(), 'name', 'LINEA_NUM', true);
    expect(next.lineLabels!.name).toEqual([...DEFAULT_LINE_LABEL_TAGS.name, 'LINEA_NUM']);
    expect(withLineLabelTag(next, 'name', 'linea_num', false).lineLabels!.name).toEqual(DEFAULT_LINE_LABEL_TAGS.name);
  });

  it('desmarcar y volver a los de por defecto; la comparación no distingue mayúsculas ni acentos', () => {
    const without = withLineLabelTag(empty(), 'size', 'SIZE', false);
    expect(without.lineLabels!.size).not.toContain('SIZE');
    expect(sameAssignment(empty(), without)).toBe(false);
    expect(withDefaultLineLabelTags(without).lineLabels).toBeNull();
    expect(normalizeTag(' Diámetro ')).toBe('DIAMETRO');
    expect(sameAssignment(empty(), { ...empty(), lineLabels: { name: DEFAULT_LINE_LABEL_TAGS.name.map((t) => t.toLowerCase()), size: DEFAULT_LINE_LABEL_TAGS.size } })).toBe(true);
  });
});

describe('válvulas cerradas', () => {
  const groups = [
    { key: 'symbol:PBV_N-CER', label: 'PBV_N-CER' },
    { key: 'symbol:PBV_NO OPER-CERR', label: 'PBV_NO OPER-CERR' },
    { key: 'symbol:PBV_N', label: 'PBV_N' },
    { key: 'symbol:CERCO', label: 'CERCO' },
  ];
  const assignment: FigureAssignment = {
    groups: { 'symbol:PBV_N-CER': 'valvula', 'symbol:PBV_NO OPER-CERR': 'valvulacorte', 'symbol:PBV_N': 'valvula', 'symbol:CERCO': 'valvula' },
    overrides: {},
    layerRoles: {},
  };

  it('sugiere como cerradas las válvulas cuyo nombre lo dice (CER, CERR…), no las que solo lo contienen', () => {
    expect(closedGroupsOf(groups, assignment)).toEqual(['symbol:PBV_N-CER', 'symbol:PBV_NO OPER-CERR']);
  });

  it('marcar o desmarcar guarda la lista completa y deja de usar la sugerencia', () => {
    const unmarked = withClosedGroup(groups, assignment, 'symbol:PBV_N-CER', false);
    expect(unmarked.closedGroups).toEqual(['symbol:PBV_NO OPER-CERR']);
    expect(closedGroupsOf(groups, withClosedGroup(groups, unmarked, 'symbol:PBV_N', true))).toEqual(['symbol:PBV_NO OPER-CERR', 'symbol:PBV_N']);
  });
});
