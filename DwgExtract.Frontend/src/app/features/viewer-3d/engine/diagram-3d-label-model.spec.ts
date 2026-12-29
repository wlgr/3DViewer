import { IDiagramNodeValue } from '../../../core/models/diagram-node-value';
import { DiagramImage2D, DiagramImageKind, DiagramScene2D, GROUND_POSITION_3D } from '../../../shared/diagram-3d/diagram-svg.models';
import { assignTitles, buildLabelModel, fadeByDistance } from './diagram-3d-label-model';

function image(id: string, kind: DiagramImageKind, x: number, y: number, width: number, height: number, label = '', extra: Partial<DiagramImage2D> = {}): DiagramImage2D {
  return {
    id,
    name: kind === 'text' ? 'input-texto' : kind === 'measurement' ? 'input-operacionales' : id,
    kind,
    rect: { x, y, width, height },
    center: { x: x + width / 2, y: y + height / 2 },
    activeId: null,
    label,
    value: label,
    position3d: GROUND_POSITION_3D,
    ...extra,
  };
}

function node(id: string, value: string, extra: Partial<IDiagramNodeValue> = {}): IDiagramNodeValue {
  return { id, value, date: '2026-10-01', color: '#FFFFFF', target: '', comments: null, targetStatus: 'unassigned', ...extra };
}

function scene(images: DiagramImage2D[]): DiagramScene2D {
  return { viewBox: null, contentBounds: null, images, arrows: [], warnings: [] };
}

// Cuadro de medición en x 100..160, y 100..110
const BOX = image('caja', 'measurement', 100, 100, 60, 10, 'B2-WD 01 PI FQ', { measurement: { name: 'TSS Hach', unit: 'ppm' } });

describe('diagram-3d-label-model: títulos de las tarjetas', () => {
  it('titula con el texto a la izquierda, alineado verticalmente', () => {
    const left = image('izq', 'text', 40, 98, 50, 14, 'Presión Entrada');
    expect(assignTitles([BOX], [left]).get('caja')?.id).toBe('izq');
  });

  it('o con el texto de encima, alineado horizontalmente', () => {
    const above = image('arriba', 'text', 100, 80, 60, 12, 'Presión');
    expect(assignTitles([BOX], [above]).get('caja')?.id).toBe('arriba');
  });

  it('ignora textos lejanos o que no están alineados', () => {
    const far = image('lejos', 'text', 0, 100, 40, 10, 'Lejos');
    const below = image('abajo', 'text', 100, 130, 60, 10, 'Abajo');
    expect(assignTitles([BOX], [far, below]).size).toBe(0);
  });

  it('un mismo texto titula solo al cuadro más cercano', () => {
    const second = image('caja2', 'measurement', 100, 125, 60, 10);
    const left = image('izq', 'text', 40, 100, 55, 30, 'Presión');
    const titles = assignTitles([BOX, second], [left]);
    expect(titles.size).toBe(1);
  });
});

describe('diagram-3d-label-model: tarjetas', () => {
  it('sin texto cerca usa la variable medida; muestra valor, unidad y el punto de información', () => {
    const model = buildLabelModel(scene([BOX]), [node('caja', '2503.167')], true);
    expect(model.cards[0]).toMatchObject({ title: 'TSS Hach', value: '2503.167', unit: 'ppm', subtitle: 'B2-WD 01 PI FQ', color: null });
  });

  it('el texto usado como título no se repite como texto suelto', () => {
    const left = image('izq', 'text', 40, 98, 50, 14, 'Presión\nEntrada');
    const title = image('titulo', 'text', 0, 0, 200, 20, 'PLANTA DESHIDRATADORA');
    const model = buildLabelModel(scene([BOX, left, title]), [], true);
    expect(model.cards[0].title).toBe('Presión Entrada');
    expect(model.texts.map((t) => t.text)).toEqual(['PLANTA DESHIDRATADORA']);
  });

  it('color del target solo si se cumple y los targets están visibles', () => {
    const matched = node('caja', '1.414', { targetStatus: 'matched', color: '#16a300', target: 'Fe total disuelto < 3' });
    expect(buildLabelModel(scene([BOX]), [matched], true).cards[0].color).toBe('#16a300');
    expect(buildLabelModel(scene([BOX]), [matched], false).cards[0].color).toBeNull();
    const noMatch = node('caja', '9', { targetStatus: 'noMatch', color: '#ff0000' });
    expect(buildLabelModel(scene([BOX]), [noMatch], true).cards[0]).toMatchObject({ color: null, unmatched: true });
  });

  it('el tooltip lleva fecha, target y clasificación', () => {
    const detail = { condition: 'Fe < 3', classification: 'Bajo' } as IDiagramNodeValue['targetDetail'];
    const card = buildLabelModel(scene([BOX]), [node('caja', '1', { targetDetail: detail })], true).cards[0];
    expect(card.tooltip).toBe('Fecha: 2026-10-01\nTarget: Fe < 3\nClasificación: Bajo');
  });

  it('un cuadro sin valor consultado muestra "No dato" y no tiene nodo', () => {
    expect(buildLabelModel(scene([BOX]), [], true).cards[0]).toMatchObject({ value: 'No dato', nodeId: null });
  });

  it('nombres de equipos y segmentos', () => {
    const pump = image('p', 'equipment', 0, 0, 20, 20, '48-P-142A');
    const segment = image('s', 'segment', 0, 50, 20, 20, 'Corriente 1');
    const model = buildLabelModel(scene([pump, segment]), [], true);
    expect(model.names).toEqual([{ equipmentId: 'p', text: '48-P-142A' }]);
    expect(model.segments).toEqual([{ name: 'Corriente 1', point: { x: 10, y: 60 } }]);
  });
});

describe('diagram-3d-label-model: paneles', () => {
  it('los cuadros apilados en columna van en un solo panel, de arriba a abajo', () => {
    const top = image('a', 'measurement', 900, 200, 60, 20);
    const middle = image('b', 'measurement', 900, 230, 60, 10);
    const bottom = image('c', 'measurement', 890, 250, 70, 10);
    const apart = image('d', 'measurement', 900, 400, 60, 10);
    const model = buildLabelModel(scene([bottom, top, apart, middle]), [], true);
    expect(model.panels.map((p) => p.rows.map((r) => r.imageId))).toEqual([['a', 'b', 'c'], ['d']]);
    expect(model.panels[0].point).toEqual({ x: (930 + 930 + 925) / 3, y: 200 });
  });
});

describe('diagram-3d-label-model: atenuación por distancia', () => {
  it('opaca cerca, transparente lejos y gradual entre las dos distancias', () => {
    expect(fadeByDistance(10, 40, 55)).toBe(1);
    expect(fadeByDistance(47.5, 40, 55)).toBeCloseTo(0.5);
    expect(fadeByDistance(80, 40, 55)).toBe(0);
  });
});
