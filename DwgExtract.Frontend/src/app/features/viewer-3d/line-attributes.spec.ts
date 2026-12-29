import { DEFAULT_LINE_LABEL_TAGS, PropertySheet } from '../../core/models/drawing.models';
import { withLineAttributes } from './line-attributes';

const sheet = (): PropertySheet => ({
  name: 'A$C57A76BA5',
  subtitle: null,
  kind: 'component',
  sections: [
    { title: 'General', items: [{ label: 'Handle', value: '11C6606' }], empty: [] },
    { title: 'Atributos', items: [{ label: 'POZO_NO', value: 'LY-201' }], empty: [] },
  ],
});
const line = { name: 'LF-LY-201', size: '3"', origin: 'Rótulo del plano (bloque 11C6608)' };

describe('withLineAttributes', () => {
  it('un pozo sin SEGMENT ni DIAMETER muestra los de su línea, con su origen', () => {
    const result = withLineAttributes(sheet(), { attributes: { POZO_NO: 'LY-201' } }, [line], DEFAULT_LINE_LABEL_TAGS);
    expect(result.sections[1].items).toEqual([
      { label: 'POZO_NO', value: 'LY-201' },
      { label: 'SEGMENT', value: 'LF-LY-201' },
      { label: 'DIAMETER', value: '3"' },
      { label: 'Origen de la línea', value: 'Rótulo del plano (bloque 11C6608)' },
    ]);
  });

  it('no toca un pozo que ya trae su SEGMENT y DIAMETER, ni uno sin tuberías rotuladas', () => {
    const own = sheet();
    expect(withLineAttributes(own, { attributes: { SEGMENT: 'LF-LY-218-4"', DIAMETER: '4"' } }, [line], DEFAULT_LINE_LABEL_TAGS)).toBe(own);
    expect(withLineAttributes(own, { attributes: {} }, [], DEFAULT_LINE_LABEL_TAGS)).toBe(own);
  });
});
