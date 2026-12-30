import {
  ComponentDto,
  ComponentGroupDto,
  DrawingScene,
  FigureAssignment,
  DEFAULT_LINE_LABEL_TAGS,
  LayerRole,
  LineDto,
  LineLabelTags,
  LinetypeRole,
  NODE_FIGURE,
  OMIT_FIGURE,
  OUTLINE_FIGURE,
} from '../../core/models/drawing.models';

/** Transformaciones puras de la asignación: cada una devuelve una copia nueva. */

export function figureOf(component: Pick<ComponentDto, 'id' | 'groupKey'>, assignment: FigureAssignment): string | null {
  return assignment.overrides[component.id] ?? assignment.groups[component.groupKey] ?? null;
}

/** Rol efectivo de una capa: el asignado o, si no hay, el que sugiere el backend. */
export function roleOfLayer(scene: Pick<DrawingScene, 'layers'>, assignment: FigureAssignment, layer: string): LayerRole {
  return assignment.layerRoles[layer] ?? scene.layers.find((l) => l.name === layer)?.suggestedRole ?? 'line';
}

/**
 * Rol de las líneas de un tipo de línea: el elegido o el sugerido (punteada = trazo plano). Un tipo que la escena no
 * describe (escenas anteriores) o una línea continua siguen a su capa.
 */
export function roleOfLinetype(scene: Pick<DrawingScene, 'linetypes'>, assignment: FigureAssignment, linetype: string | null | undefined): LinetypeRole {
  if (!linetype) return 'pipe';
  const key = linetype.toUpperCase();
  const chosen = Object.entries(assignment.linetypeRoles ?? {}).find(([name]) => name.toUpperCase() === key)?.[1];
  return chosen ?? scene.linetypes?.find((t) => t.name.toUpperCase() === key)?.suggestedRole ?? 'pipe';
}

/**
 * Rol efectivo de una línea suelta: el de su capa, salvo que su tipo de línea diga que no es tubería (p. ej. punteada):
 * entonces es un trazo plano.
 */
export function roleOfLine(
  scene: Pick<DrawingScene, 'layers' | 'linetypes'>,
  assignment: FigureAssignment,
  line: Pick<LineDto, 'layer' | 'linetype'>,
): LayerRole {
  const role = roleOfLayer(scene, assignment, line.layer);
  return (role === 'pipe' || role === 'signal') && roleOfLinetype(scene, assignment, line.linetype) === 'line' ? 'line' : role;
}

/** Nombre de un tipo de válvula que dice que está cerrada: CER, CERR, CERRADA, CLOSED, NC (normalmente cerrada). */
const CLOSED_NAME = /(^|[^A-Z])(CER|CERR|CERRADA|CERRADO|CLOSED|NC)([^A-Z]|$)/i;

/** Grupos de válvulas cerradas sugeridos por su nombre (solo los que tienen figura de válvula). */
export function suggestedClosedGroups(groups: readonly Pick<ComponentGroupDto, 'key' | 'label'>[], assignment: FigureAssignment): string[] {
  return groups.filter((g) => /^valvula/i.test(assignment.groups[g.key] ?? '') && CLOSED_NAME.test(g.label)).map((g) => g.key);
}

/** Grupos de válvulas cerradas: los elegidos o, si nunca se eligieron, los sugeridos por su nombre. */
export function closedGroupsOf(groups: readonly Pick<ComponentGroupDto, 'key' | 'label'>[], assignment: FigureAssignment): string[] {
  return assignment.closedGroups ?? suggestedClosedGroups(groups, assignment);
}

/** Marca o desmarca un grupo como válvula cerrada (se guarda la lista completa: deja de usarse la sugerencia). */
export function withClosedGroup(
  groups: readonly Pick<ComponentGroupDto, 'key' | 'label'>[],
  assignment: FigureAssignment,
  groupKey: string,
  closed: boolean,
): FigureAssignment {
  const current = closedGroupsOf(groups, assignment).filter((key) => key !== groupKey);
  return { ...assignment, closedGroups: closed ? [...current, groupKey] : current };
}

export function withLinetypeRole(assignment: FigureAssignment, linetype: string, role: LinetypeRole): FigureAssignment {
  return { ...assignment, linetypeRoles: { ...(assignment.linetypeRoles ?? {}), [linetype]: role } };
}

/** Tuberías que se dibujan en 3D: las de Plant y las líneas abiertas de capas con rol de tubería o señal. */
export function pipeCount(scene: Pick<DrawingScene, 'layers' | 'linetypes' | 'pipes' | 'lines'>, assignment: FigureAssignment): number {
  const isPipe = (role: LayerRole) => role === 'pipe' || role === 'signal';
  return (
    scene.pipes.filter((p) => isPipe(roleOfLayer(scene, assignment, p.layer))).length +
    scene.lines.filter((l) => !l.closed && !l.symbolOutline && isPipe(roleOfLine(scene, assignment, l))).length
  );
}

/** Bloques que se reconocen como nodo del P&ID por su nombre. */
const NODE_GROUP_LABEL = /^nodos?$/i;

/** Equipos de un plano de planta en PDF ("Planta - Tanque (ATK)"): el backend saca el tipo de la letra del tag. */
const PLOT_PLAN_GROUP = /^Planta - (\p{L}+) \(/u;
const PLOT_PLAN_FIGURES: Record<string, string> = {
  Tanque: 'tanque',
  Bomba: 'bomba',
  Separador: 'vasija',
  Vasija: 'vasija',
  Tratador: 'tratador',
  Calentador: 'reboiler',
  Intercambiador: 'intercambiadorCalor',
};

function suggestedFigure(group: Pick<ComponentGroupDto, 'key' | 'label'>): string | undefined {
  const name = groupName(group);
  if (NODE_GROUP_LABEL.test(name)) return NODE_FIGURE;
  const kind = PLOT_PLAN_GROUP.exec(name)?.[1];
  return kind === undefined ? undefined : PLOT_PLAN_FIGURES[kind];
}

/**
 * Figuras propuestas para los grupos que todavía no tienen una: los bloques llamados "NODO" son nodos y los equipos de un
 * plano de planta en PDF toman la de su tipo. La propuesta no
 * se guarda sola: en la pantalla de asignación queda como un cambio pendiente que el usuario guarda o cambia.
 */
export function withSuggestedFigures(scene: Pick<DrawingScene, 'groups'>, assignment: FigureAssignment): FigureAssignment {
  const suggested = scene.groups.flatMap((g): [string, string][] => {
    const figure = assignment.groups[g.key] === undefined ? suggestedFigure(g) : undefined;
    return figure === undefined ? [] : [[g.key, figure]];
  });
  if (suggested.length === 0) return assignment;
  return { ...assignment, groups: { ...assignment.groups, ...Object.fromEntries(suggested) } };
}

/** Nombre del bloque o símbolo del grupo (la clave es "symbol:NODO", "block:NODO"…). */
function groupName(group: Pick<ComponentGroupDto, 'key' | 'label'>): string {
  return group.key.includes(':') ? group.key.slice(group.key.indexOf(':') + 1) : group.label;
}

export function withGroupFigure(assignment: FigureAssignment, groupKey: string, figureId: string | null): FigureAssignment {
  const groups = { ...assignment.groups };
  if (figureId === null) delete groups[groupKey];
  else groups[groupKey] = figureId;
  return { ...assignment, groups };
}

/** Excepción para un elemento. Si coincide con la figura del grupo, se elimina (no es una excepción). */
export function withOverride(
  assignment: FigureAssignment,
  component: Pick<ComponentDto, 'id' | 'groupKey'>,
  figureId: string | null,
): FigureAssignment {
  const overrides = { ...assignment.overrides };
  if (figureId === null || figureId === assignment.groups[component.groupKey]) delete overrides[component.id];
  else overrides[component.id] = figureId;
  return { ...assignment, overrides };
}

/** La misma excepción (o ninguna, con null) para varios elementos a la vez. */
export function withOverrides(
  assignment: FigureAssignment,
  components: readonly Pick<ComponentDto, 'id' | 'groupKey'>[],
  figureId: string | null,
): FigureAssignment {
  return components.reduce((acc, component) => withOverride(acc, component, figureId), assignment);
}

/** Quita todas las excepciones de un grupo: todos sus elementos vuelven a la figura del grupo. */
export function withoutGroupOverrides(assignment: FigureAssignment, group: Pick<ComponentGroupDto, 'componentIds'>): FigureAssignment {
  const overrides = { ...assignment.overrides };
  group.componentIds.forEach((id) => delete overrides[id]);
  return { ...assignment, overrides };
}

export function withLayerRole(assignment: FigureAssignment, layer: string, role: LayerRole): FigureAssignment {
  return { ...assignment, layerRoles: { ...assignment.layerRoles, [layer]: role } };
}

/**
 * Aplica sobre la asignación actual lo importado de un archivo (lo importado gana). Las excepciones que quedan
 * iguales a la figura de su grupo se eliminan, igual que en withOverride.
 */
export function withImported(
  assignment: FigureAssignment,
  imported: FigureAssignment,
  components: readonly Pick<ComponentDto, 'id' | 'groupKey'>[],
): FigureAssignment {
  const groups = { ...assignment.groups, ...imported.groups };
  const merged = { ...assignment.overrides, ...imported.overrides };
  const groupKeyOf = new Map(components.map((c) => [c.id, c.groupKey]));
  const overrides = Object.fromEntries(
    Object.entries(merged).filter(([id, figure]) => {
      const groupKey = groupKeyOf.get(id);
      return groupKey === undefined || groups[groupKey] !== figure;
    }),
  );
  return {
    groups,
    overrides,
    layerRoles: { ...assignment.layerRoles, ...imported.layerRoles },
    linetypeRoles: { ...(assignment.linetypeRoles ?? {}), ...(imported.linetypeRoles ?? {}) },
    closedGroups: imported.closedGroups ?? assignment.closedGroups ?? null,
    lineLabels: imported.lineLabels ?? assignment.lineLabels ?? null,
  };
}

/** Quita las figuras que no están en el catálogo (salvo las especiales). Devuelve cuántas entradas quitó. */
export function withoutUnknownFigures(
  assignment: FigureAssignment,
  known: ReadonlySet<string>,
): { assignment: FigureAssignment; removed: number } {
  let removed = 0;
  const keep = (entries: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(entries).filter(([, figure]) => {
        const ok = known.has(figure) || figure === OUTLINE_FIGURE || figure === OMIT_FIGURE;
        if (!ok) removed++;
        return ok;
      }),
    );
  return { assignment: { ...assignment, groups: keep(assignment.groups), overrides: keep(assignment.overrides) }, removed };
}

export function assignedGroupCount(groups: ComponentGroupDto[], assignment: FigureAssignment): number {
  return groups.filter((g) => assignment.groups[g.key] !== undefined).length;
}

export function overrideCount(group: ComponentGroupDto, assignment: FigureAssignment): number {
  return group.componentIds.filter((id) => assignment.overrides[id] !== undefined).length;
}

export function sameAssignment(a: FigureAssignment | null, b: FigureAssignment | null): boolean {
  if (!a || !b) return a === b;
  const equal = (x: Record<string, string>, y: Record<string, string>) => {
    const keys = Object.keys(x);
    return keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k]);
  };
  return equal(a.groups, b.groups) && equal(a.overrides, b.overrides) && equal(a.layerRoles, b.layerRoles) && sameTags(a.lineLabels, b.lineLabels);
}

/** Atributos de rótulo en uso: los elegidos o, si no hay, los de por defecto. */
export function lineLabelTagsOf(assignment: Pick<FigureAssignment, 'lineLabels'>): LineLabelTags {
  return assignment.lineLabels ?? DEFAULT_LINE_LABEL_TAGS;
}

/** Marca o desmarca un atributo como nombre o diámetro de las líneas (se guarda la lista completa). */
export function withLineLabelTag(assignment: FigureAssignment, kind: keyof LineLabelTags, tag: string, on: boolean): FigureAssignment {
  const current = lineLabelTagsOf(assignment);
  const key = normalizeTag(tag);
  const list = current[kind].filter((t) => normalizeTag(t) !== key);
  return { ...assignment, lineLabels: { ...current, [kind]: on ? [...list, tag] : list } };
}

/** Vuelve a los atributos de rótulo por defecto. */
export function withDefaultLineLabelTags(assignment: FigureAssignment): FigureAssignment {
  return { ...assignment, lineLabels: null };
}

/** Un nombre de atributo sin mayúsculas, acentos ni espacios a los lados ("Diámetro " = "DIAMETRO"). */
export function normalizeTag(tag: string): string {
  // Quita las marcas diacríticas que separa NFD (U+0300 a U+036F)
  return tag.normalize('NFD').replace(/\p{Mn}/gu, '').trim().toUpperCase();
}

function sameTags(a: LineLabelTags | null | undefined, b: LineLabelTags | null | undefined): boolean {
  const x = a ?? DEFAULT_LINE_LABEL_TAGS;
  const y = b ?? DEFAULT_LINE_LABEL_TAGS;
  const same = (p: string[], q: string[]) => p.length === q.length && p.every((t) => q.some((u) => normalizeTag(u) === normalizeTag(t)));
  return same(x.name, y.name) && same(x.size, y.size);
}
