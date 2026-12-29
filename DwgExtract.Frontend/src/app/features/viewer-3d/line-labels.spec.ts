import { DEFAULT_LINE_LABEL_TAGS, Point2, TextDto } from '../../core/models/drawing.models';
import { PipeRun } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { assignLineLabels, collectLineLabels, labeledLines, LineLabel, planTextWithoutDiameter, splitSegmentName } from './line-labels';

/** 1 unidad del dibujo = 1 px, sin invertir Y (los rótulos de prueba están definidos ya en px). */
const toPx = (p: Point2): DiagramPoint => ({ x: p[0], y: p[1] });
const text = (ownerId: string, attribute: string, value: string, x: number, y: number, rotation = 0): TextDto => ({
  id: `${ownerId}.${attribute}`,
  layer: '0',
  text: value,
  position: [x, y],
  height: 2,
  rotation,
  ownerId,
  attribute,
});
const run = (id: string, points: DiagramPoint[], start: PipeRun['start'] = { kind: 'free' }, end: PipeRun['end'] = { kind: 'free' }): PipeRun => ({
  id,
  arrowIds: [id],
  segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
  start,
  end,
  color: '#000000',
  strokeWidth: 4,
  activeId: null,
  flowConsistent: true,
});
const label = (name: string, x: number, y: number, extra: Partial<LineLabel> = {}): LineLabel => ({
  ownerId: `R-${name}`,
  name,
  size: '12"',
  anchor: { x, y },
  direction: { x: 1, y: 0 },
  height: 2,
  ownerIsComponent: false,
  ...extra,
});
const equipment = (id: string) => ({ kind: 'equipment' as const, connection: { equipmentId: id } as never });

describe('collectLineLabels', () => {
  it('un bloque con SEGMENT y DIAMETER es un rótulo; uno con solo SIZE (una válvula) no', () => {
    const labels = collectLineLabels(
      [text('S1', 'SEGMENT', '20-1.08.03', 40, -4), text('S1', 'DIAMETER', '12"', 40, 3), text('V1', 'SIZE', '6"', 80, 0)],
      [{ id: 'V1' }],
      DEFAULT_LINE_LABEL_TAGS,
      toPx,
      1,
    );
    expect(labels.map((l) => [l.ownerId, l.name, l.size, l.ownerIsComponent])).toEqual([['S1', '20-1.08.03', '12"', false]]);
  });

  it('reconoce los atributos elegidos sin distinguir mayúsculas ni acentos', () => {
    const labels = collectLineLabels([text('S1', 'línea_num', 'A-1', 0, 0), text('S1', 'Pulg', '4"', 0, 4)], [], { name: ['LINEA_NUM'], size: ['PULG'] }, toPx, 1);
    expect(labels.map((l) => [l.name, l.size])).toEqual([['A-1', '4"']]);
  });
});

describe('splitSegmentName', () => {
  it('quita el diámetro en pulgadas del final del nombre del segmento', () => {
    expect(splitSegmentName('LF-LY-218-4"')).toEqual({ segment: 'LF-LY-218', diameter: '4"' });
    expect(splitSegmentName('LF-CY-32-12"')).toEqual({ segment: 'LF-CY-32', diameter: '12"' });
    expect(splitSegmentName('LF-LY-1-1 1/2"')).toEqual({ segment: 'LF-LY-1', diameter: '1 1/2"' });
    expect(splitSegmentName('LF-LY-9-2.5”')).toEqual({ segment: 'LF-LY-9', diameter: '2.5"' });
  });

  it('deja entero un nombre que no termina en pulgadas', () => {
    expect(splitSegmentName('20-2.08-09')).toEqual({ segment: '20-2.08-09', diameter: null });
    expect(splitSegmentName('4"')).toEqual({ segment: '4"', diameter: null });
    // La comilla del final cierra una cita
    expect(splitSegmentName('LOCACION "LY-10"')).toEqual({ segment: 'LOCACION "LY-10"', diameter: null });
  });

  it('los textos del plano muestran el nombre de la línea sin su diámetro', () => {
    const tags = DEFAULT_LINE_LABEL_TAGS.name;
    expect(planTextWithoutDiameter({ text: 'LF-LY-218-4"', attribute: 'SEGMENT' }, tags)).toBe('LF-LY-218');
    // Un rótulo escrito como texto suelto
    expect(planTextWithoutDiameter({ text: 'LF-CY-26-4"', attribute: null }, tags)).toBe('LF-CY-26');
    // El diámetro y las notas quedan igual
    expect(planTextWithoutDiameter({ text: '4"', attribute: 'DIAMETER' }, tags)).toBe('4"');
    expect(planTextWithoutDiameter({ text: 'TUBO DE 2-4"', attribute: null }, tags)).toBe('TUBO DE 2-4"');
    expect(planTextWithoutDiameter({ text: 'LOCACION "LY-10"', attribute: null }, tags)).toBe('LOCACION "LY-10"');
  });

  it('el rótulo usa el nombre sin diámetro y conserva el DIAMETER del plano, o el del nombre si no lo trae', () => {
    const tags = DEFAULT_LINE_LABEL_TAGS;
    const [withSize] = collectLineLabels([text('A', 'SEGMENT', 'LF-LY-218-4"', 0, 0), text('A', 'DIAMETER', '6"', 0, -4)], [], tags, toPx, 1);
    expect([withSize.name, withSize.size]).toEqual(['LF-LY-218', '6"']);
    const [withoutSize] = collectLineLabels([text('B', 'SEGMENT', 'LF-LY-121-4"', 0, 0)], [], tags, toPx, 1);
    expect([withoutSize.name, withoutSize.size]).toEqual(['LF-LY-121', '4"']);
  });
});

describe('collectLineLabels con textos sueltos', () => {
  it('un texto suelto con nombre de línea y diámetro es un rótulo; una nota no', () => {
    const loose = (id: string, value: string): TextDto => ({ id, layer: '02-Pozo Inactivo', text: value, position: [0, 0], height: 2, rotation: 0 });
    const labels = collectLineLabels([loose('t1', 'LF-CY-26-4"'), loose('t2', 'TUBO DE 2-4"'), loose('t3', '20-2.08-09')], [], DEFAULT_LINE_LABEL_TAGS, toPx, 1);
    expect(labels.map((l) => [l.ownerId, l.name, l.size])).toEqual([['t1', 'LF-CY-26', '4"']]);
  });
});

describe('labeledLines', () => {
  const p = (x: number, y: number): DiagramPoint => ({ x, y });
  it('una punteada con su propio rótulo lo conserva, también en los trazos unidos a ella; sin rótulo no', () => {
    const lines = [
      // Punteada amarilla con rótulo encima (como LF-LY-201-3"), partida en dos trazos
      { id: 'amarilla-1', layer: '00-ACTUALIZA', points: [p(0, 0), p(50, 0)] },
      { id: 'amarilla-2', layer: '00-ACTUALIZA', points: [p(50, 0), p(80, 0)] },
      // Empalme punteado sin rótulo (como el de LY-121) y una continua con rótulo al lado
      { id: 'empalme', layer: '0', points: [p(0, 100), p(60, 100)] },
      { id: 'continua', layer: '02-1', points: [p(0, 140), p(60, 140)] },
    ];
    const labels = [label('LF-LY-201', 20, -3), label('20-2.03.01', 30, 136)];
    const result = labeledLines(labels, lines, new Set(['amarilla-1', 'amarilla-2', 'empalme']), 1);
    expect([...result].sort()).toEqual(['amarilla-1', 'amarilla-2', 'continua']);
  });

  it('el rótulo es de la línea más cercana: la punteada no se apropia del de su vecina continua', () => {
    const lines = [
      { id: 'continua', layer: '02-1', points: [p(0, 0), p(60, 0)] },
      { id: 'punteada', layer: '0', points: [p(0, 5), p(60, 5)] },
    ];
    expect([...labeledLines([label('20-1', 30, -2)], lines, new Set(['punteada']), 1)]).toEqual(['continua']);
  });

  describe('rótulo de un componente (un pozo que rotula su salida)', () => {
    // Pozo como LY-242: su salida va de x=20 a x=150 sobre y=0 y el rótulo corre junto a ella
    const wellLabel = label('LF-LY-242', 80, -1, { ownerId: 'POZO', ownerIsComponent: true });
    const ownStrokes = new Map([['POZO', [[p(20, 0), p(150, 0)] as const]]]);

    it('una punteada que corre junto a la salida del pozo no se queda con su rótulo, ni los trazos unidos a ella', () => {
      const lines = [
        // Línea inactiva punteada a un lado de la salida, que dobla cerca de su punta sin tocar el eje
        { id: 'inactiva-1', layer: 'INACTIVAS', points: [p(30, 4), p(150, 4)] },
        { id: 'inactiva-2', layer: 'INACTIVAS', points: [p(150, 4), p(150, 300)] },
      ];
      const dashed = new Set(['inactiva-1', 'inactiva-2']);
      // Sin el dibujo del pozo, la punteada es la candidata más cercana (el error que se corrige)
      expect([...labeledLines([wellLabel], lines, dashed, 3)].sort()).toEqual(['inactiva-1', 'inactiva-2']);
      expect([...labeledLines([wellLabel], lines, dashed, 3, ownStrokes)]).toEqual([]);
    });

    it('una punteada que continúa la salida desde su punta sí lleva el rótulo del pozo, y sus trazos encadenados', () => {
      const lines = [
        { id: 'flujo-1', layer: 'INACTIVAS', points: [p(151, 0), p(300, 0)] },
        { id: 'flujo-2', layer: 'INACTIVAS', points: [p(300, 0), p(300, 200)] },
        { id: 'al-lado', layer: 'INACTIVAS', points: [p(30, 4), p(150, 4)] },
      ];
      const result = labeledLines([wellLabel], lines, new Set(['flujo-1', 'flujo-2', 'al-lado']), 3, ownStrokes);
      expect([...result].sort()).toEqual(['flujo-1', 'flujo-2']);
    });

    it('si una línea pasa más cerca del rótulo que el dibujo del componente, el rótulo es de la línea', () => {
      const lines = [{ id: 'punteada', layer: '0', points: [p(20, -1.5), p(150, -1.5)] }];
      expect([...labeledLines([wellLabel], lines, new Set(['punteada']), 3, ownStrokes)]).toEqual(['punteada']);
    });

    it('las cuerdas cortas de un círculo dibujado por tramos no cuentan como salida', () => {
      const chords = new Map([['POZO', [[p(79, 0), p(80, 0)] as const, [p(80, 0), p(81, 0)] as const]]]);
      const lines = [{ id: 'punteada', layer: '0', points: [p(20, 3), p(150, 3)] }];
      expect([...labeledLines([wellLabel], lines, new Set(['punteada']), 3, chords)]).toEqual(['punteada']);
    });
  });
});

describe('assignLineLabels', () => {
  it('el rótulo va al tramo paralelo que pasa junto a él, no a uno perpendicular ni a uno lejano', () => {
    const runs = [run('cerca', [{ x: 0, y: 0 }, { x: 100, y: 0 }]), run('perpendicular', [{ x: 50, y: -50 }, { x: 50, y: 50 }]), run('lejos', [{ x: 0, y: 40 }, { x: 100, y: 40 }])];
    const lines = assignLineLabels([label('20-1.08.03', 30, -3)], runs);
    expect([...lines.keys()]).toEqual(['cerca']);
    expect(lines.get('cerca')).toMatchObject({ name: '20-1.08.03', size: '12"', inheritedVia: null });
  });

  it('entre dos tramos paralelos cercanos gana el más próximo', () => {
    const runs = [run('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }]), run('b', [{ x: 0, y: 5 }, { x: 100, y: 5 }])];
    expect([...assignLineLabels([label('X', 50, 4)], runs).keys()]).toEqual(['b']);
  });

  it('el rótulo de un pozo va a la tubería que sale de él aunque el texto quede lejos', () => {
    const runs = [run('linea', [{ x: 0, y: 0 }, { x: 100, y: 0 }], equipment('POZO'))];
    const lines = assignLineLabels([label('LF-LY-224-4"', 500, 500, { ownerId: 'POZO', ownerIsComponent: true, direction: { x: 0, y: 1 } })], runs);
    expect(lines.get('linea')?.name).toBe('LF-LY-224-4"');
  });

  it('se hereda a través de una válvula en línea, pero no a través de un nodo', () => {
    const runs = [
      run('pozo', [{ x: 0, y: 0 }, { x: 100, y: 0 }], { kind: 'free' }, equipment('V1')),
      run('tras-valvula', [{ x: 110, y: 0 }, { x: 200, y: 0 }], equipment('V1'), { kind: 'node', nodeId: 'N' }),
      run('tras-nodo', [{ x: 200, y: 0 }, { x: 300, y: 0 }], { kind: 'node', nodeId: 'N' }),
    ];
    const lines = assignLineLabels([label('LF-LY-224-4"', 50, -3)], runs);
    expect(lines.get('tras-valvula')).toMatchObject({ name: 'LF-LY-224-4"', inheritedVia: 'V1' });
    expect(lines.has('tras-nodo')).toBe(false);
  });

  it('un tramo con dos rótulos distintos muestra los dos', () => {
    const lines = assignLineLabels([label('A', 20, -3), label('B', 80, -3, { size: '8"' })], [run('t', [{ x: 0, y: 0 }, { x: 100, y: 0 }])]);
    expect(lines.get('t')).toMatchObject({ name: 'A / B', size: '12" / 8"' });
  });
});
