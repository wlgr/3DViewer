import { buildXlsx, columnName, crc32, zipStored } from './xlsx';

/** Lee un ZIP sin compresión por su directorio central: nombre → contenido. */
function unzipStored(zip: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(zip.subarray(offset + 46, offset + 46 + nameLength));
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const data = zip.subarray(local + 30 + nameLength, local + 30 + nameLength + size);
    // El CRC del directorio y el de la cabecera local son el del contenido
    expect(view.getUint32(offset + 16, true)).toBe(crc32(data));
    expect(view.getUint32(local + 14, true)).toBe(crc32(data));
    files.set(name, data);
    offset += 46 + nameLength;
  }
  return files;
}

describe('xlsx', () => {
  it('crc32 da el valor de referencia', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('nombra las columnas como Excel', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('zipStored guarda cada archivo íntegro, con nombres en UTF-8', () => {
    const data = new TextEncoder().encode('línea de flujo');
    const files = unzipStored(zipStored([{ name: 'a/ñ.txt', data }, { name: 'vacío.txt', data: new Uint8Array() }]));
    expect([...files.keys()]).toEqual(['a/ñ.txt', 'vacío.txt']);
    expect(new TextDecoder().decode(files.get('a/ñ.txt'))).toBe('línea de flujo');
  });

  it('arma un libro con las partes que Excel exige y la hoja con encabezado, filas y texto escapado', () => {
    const files = unzipStored(
      buildXlsx({ name: 'Líneas: flujo/1', header: ['Segmento', 'Línea de flujo', 'Pozo'], rows: [['20-2.02.18', 'LF-LY-097', 'LY-097'], ['A & B <x>', '4"', '']] }),
    );
    expect([...files.keys()].sort()).toEqual(
      ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'].sort(),
    );
    const text = (name: string) => new TextDecoder().decode(files.get(name));
    // El nombre de la hoja no lleva los caracteres que Excel prohíbe
    expect(text('xl/workbook.xml')).toContain('<sheet name="Líneas  flujo 1" sheetId="1" r:id="rId1"/>');
    const sheet = text('xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Segmento</t></is></c>');
    expect(sheet).toContain('<c r="B2" t="inlineStr"><is><t xml:space="preserve">LF-LY-097</t></is></c>');
    expect(sheet).toContain('<t xml:space="preserve">A &amp; B &lt;x&gt;</t>');
    expect(sheet).toContain('<t xml:space="preserve">4&quot;</t>');
    expect(sheet).toContain('<autoFilter ref="A1:C3"/>');
    // XML bien formado
    for (const name of files.keys()) {
      const doc = new DOMParser().parseFromString(text(name), 'application/xml');
      expect(doc.querySelector('parsererror')).toBeNull();
    }
  });
});
