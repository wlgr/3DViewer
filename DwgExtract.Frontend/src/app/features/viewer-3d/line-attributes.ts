import { ComponentDto, LineLabelTags, PropertySheet } from '../../core/models/drawing.models';
import { normalizeTag } from '../assign/assignment-state';
// Solo el tipo: una importación de valor sacaría el visor (y three.js) del @defer
import type { PipeLineDetails } from './dwg-viewer-3d';

const ATTRIBUTES_TITLE = 'Atributos';

/**
 * Ficha de un equipo con los atributos de su línea que su bloque no trae. Un pozo pegado como bloque nuevo (A$C…) pierde
 * su SEGMENT y DIAMETER: el rótulo queda en otro bloque junto a la línea. Se toman de las tuberías que llegan al equipo
 * (su conexión real en la red 3D), con su origen, en la sección "Atributos". Los del bloque nunca se reemplazan.
 */
export function withLineAttributes(
  sheet: PropertySheet,
  component: Pick<ComponentDto, 'attributes'>,
  lines: readonly PipeLineDetails[],
  tags: LineLabelTags,
): PropertySheet {
  if (lines.length === 0) return sheet;
  const has = (list: readonly string[]) =>
    Object.entries(component.attributes ?? {}).some(([key, value]) => value.trim() && list.some((tag) => normalizeTag(tag) === normalizeTag(key)));
  const items: { label: string; value: string }[] = [];
  if (!has(tags.name)) items.push(...lines.map((line) => ({ label: labelOf(tags.name, 'SEGMENT'), value: line.name })));
  if (!has(tags.size)) items.push(...lines.filter((line) => line.size).map((line) => ({ label: labelOf(tags.size, 'DIAMETER'), value: line.size! })));
  if (items.length === 0) return sheet;
  // De dónde salen: no son del bloque sino del rótulo de su línea
  items.push({ label: 'Origen de la línea', value: [...new Set(lines.map((line) => line.origin))].join(' · ') });

  const index = sheet.sections.findIndex((s) => s.title === ATTRIBUTES_TITLE);
  const sections =
    index >= 0
      ? sheet.sections.map((s, i) => (i === index ? { ...s, items: [...s.items, ...items] } : s))
      : [...sheet.sections, { title: ATTRIBUTES_TITLE, items, empty: [] }];
  return { ...sheet, sections };
}

/** Nombre del atributo que se muestra: el habitual si está entre los elegidos, si no el primero. */
function labelOf(tags: readonly string[], usual: string): string {
  return tags.find((t) => normalizeTag(t) === normalizeTag(usual)) ?? tags[0] ?? usual;
}
