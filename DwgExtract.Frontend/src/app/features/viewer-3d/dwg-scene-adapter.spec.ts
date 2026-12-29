import { ComponentDto, DrawingScene, FigureAssignment, LineDto } from '../../core/models/drawing.models';
import { MEDIAN_COMPONENT_PX, SIGNAL_STROKE_PX, adaptDrawingScene, toRotation3d } from './dwg-scene-adapter';

function component(id: string, groupKey: string, x: number, y: number, size: number, rotation = 0): ComponentDto {
  return {
    id,
    source: 'INSERT',
    layer: 'Mechanical',
    color: '#FFFFFF',
    groupKey,
    symbol: null,
    match: null,
    position: [x, y],
    rotation,
    size,
    bbox: [x - size / 2, y - size / 4, x + size / 2, y + size / 4],
    tag: id === 'V1' ? 'HA-597' : null,
    nominalSize: null,
    attributes: {},
    outline: { segments: [], circles: [], filled: false },
  };
}

function line(id: string, layer: string, closed = false): LineDto {
  return { id, layer, color: '#FF0000', points: [[0, 0], [10, 0]], closed };
}

const scene: DrawingScene = {
  schemaVersion: 1,
  source: {
    fileName: 'x.dwg', sha256: '', version: 'AC1027', units: 'Meters', producer: 'AutoCAD', proxyGraphics: true,
    extents: { min: [0, 0], max: [100, 50] }, gapTolerance: 12, entityCounts: {}, unknownClasses: {}, unhandled: {},
    notificationCount: 0, warnings: [],
  },
  properties: {},
  layers: [
    { name: 'Process', color: '#FFFFFF', visible: true, suggestedRole: 'pipe', lineCount: 2 },
    { name: 'Notas', color: '#FFFFFF', visible: true, suggestedRole: 'line', lineCount: 1 },
  ],
  pipes: [
    {
      id: 'P1', layer: 'Process', color: '#FFFFFF', source: 'SLINE', vertices: [[0, 40], [50, 40], [50, 10]],
      start: { point: [0, 40], kind: 'open', connectsTo: null }, end: { point: [50, 10], kind: 'asset', connectsTo: 'V1' }, quality: 'simple',
    },
  ],
  components: [
    component('V1', 'symbol:GATE', 50, 10, 10),
    component('V2', 'symbol:GATE', 20, 40, 10, Math.PI / 2),
    component('T1', 'symbol:TANK', 80, 25, 30),
  ],
  groups: [],
  lines: [line('L1', 'Process'), line('L2', 'Process', true), line('L3', 'Notas')],
  texts: [{ id: 'X1', layer: 'Notas', text: 'TK-1', position: [80, 45], height: 2, rotation: 0 }],
};

const assignment = (patch: Partial<FigureAssignment> = {}): FigureAssignment => ({
  groups: { 'symbol:GATE': 'valvula', 'symbol:TANK': 'tanque' },
  overrides: {},
  layerRoles: {},
  ...patch,
});

describe('adaptDrawingScene', () => {
  it('escala para que el componente mediano mida MEDIAN_COMPONENT_PX e invierte Y', () => {
    const adapted = adaptDrawingScene(scene, assignment(), { includeTexts: false });
    expect(adapted.unitToPx).toBeCloseTo(MEDIAN_COMPONENT_PX / 10);
    // (50, 10) en el dibujo: x = 50·4 = 200; y = (50 − 10)·4 = 160
    const v1 = adapted.diagram.images.find((i) => i.id === 'V1')!;
    expect(v1.center).toEqual({ x: 200, y: 160 });
    expect(v1.rect).toEqual({ x: 180, y: 150, width: 40, height: 20 });
    expect(v1.label).toBe('HA-597');
    expect(adapted.diagram.viewBox).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    // El encuadre cubre equipos y tuberías, no los extents completos: x de 0 (tuberías) a 380 (tanque),
    // y de 30 (V2) a 200 (línea L1 de la capa de tuberías, en y = 0 del dibujo)
    expect(adapted.diagram.contentBounds).toEqual({ x: 0, y: 30, width: 380, height: 170 });
  });

  it('cada figura del catálogo es un equipo; la excepción del elemento manda', () => {
    const adapted = adaptDrawingScene(scene, assignment({ overrides: { V2: 'valvulacorte' } }), { includeTexts: false });
    const names = Object.fromEntries(adapted.diagram.images.map((i) => [i.id, i.name]));
    expect(names).toEqual({ V1: 'valvula', V2: 'valvulacorte', T1: 'tanque' });
    expect(adapted.diagram.images.every((i) => i.kind === 'equipment')).toBe(true);
    expect(adapted.counts.modeled).toBe(3);
  });

  it('omitidos no aparecen; silueta y sin asignar van como silueta plana', () => {
    const adapted = adaptDrawingScene(
      scene,
      assignment({ groups: { 'symbol:TANK': '@outline' }, overrides: { V1: '@omit' } }),
      { includeTexts: false },
    );
    expect(adapted.diagram.images.length).toBe(0);
    expect(adapted.outlines.map((c) => c.id).sort()).toEqual(['T1', 'V2']);
    expect(adapted.counts).toEqual({ modeled: 0, outlined: 1, omitted: 1, unassigned: 1, pipes: 2 });
  });

  it('las tuberías y las líneas abiertas de capas "tubería" son flechas sin punta', () => {
    // Sin figura en las válvulas, nada corta la tubería P1
    const adapted = adaptDrawingScene(scene, assignment({ groups: { 'symbol:TANK': 'tanque' } }), { includeTexts: false });
    expect(adapted.diagram.arrows.map((a) => a.id)).toEqual(['P1', 'LL1']);
    const p1 = adapted.diagram.arrows[0];
    expect(p1.hasHead).toBe(false);
    expect(p1.segments.length).toBe(2);
    // Termina en V1 (sin figura): sigue en su dirección hasta salir de la caja (y 150–170) más 1 px
    expect(p1.end).toEqual({ x: 200, y: 171 });
    // La polilínea cerrada de la capa de tuberías y la línea de "Notas" quedan como trazo plano
    expect(adapted.flatLines.map((l) => l.id)).toEqual(['L2', 'L3']);
  });

  it('una válvula con figura sobre la tubería la corta en los bordes de su caja', () => {
    const adapted = adaptDrawingScene(scene, assignment(), { includeTexts: false });
    expect(adapted.diagram.arrows.map((a) => a.id)).toEqual(['P1#1', 'P1#2', 'LL1']);
    const [before, after] = adapted.diagram.arrows;
    // V2 ocupa x 60–100 en y = 40
    expect(before.start).toEqual({ x: 0, y: 40 });
    expect(before.end).toEqual({ x: 60, y: 40 });
    expect(after.start).toEqual({ x: 100, y: 40 });
    // Termina dentro de V1 (con figura): no se corta ni se prolonga, el ruteo la lleva al equipo
    expect(after.end).toEqual({ x: 200, y: 160 });
  });

  it('el rol de capa elegido por el usuario reemplaza al sugerido, también para las tuberías de Plant', () => {
    const adapted = adaptDrawingScene(scene, assignment({ layerRoles: { Process: 'hidden', Notas: 'pipe' } }), { includeTexts: true });
    expect(adapted.diagram.arrows.map((a) => a.id)).toEqual(['LL3']);
    expect(adapted.flatLines).toEqual([]);
    expect(adapted.diagram.images.filter((i) => i.kind === 'text').map((i) => i.label)).toEqual(['TK-1']);
  });

  it('el dibujo de un símbolo queda plano aunque su capa sea de tuberías', () => {
    const withOutline: DrawingScene = { ...scene, lines: [...scene.lines, { ...line('L4', 'Notas'), symbolOutline: true }] };
    const adapted = adaptDrawingScene(withOutline, assignment({ layerRoles: { Notas: 'pipe' } }), { includeTexts: false });
    expect(adapted.diagram.arrows.some((a) => a.id.startsWith('LL4'))).toBe(false);
    // L3 está dibujada encima de L1 (misma geometría): queda una sola tubería, que recuerda a la otra
    expect(adapted.diagram.arrows.some((a) => a.id.startsWith('LL1'))).toBe(true);
    expect(adapted.diagram.arrows.some((a) => a.id.startsWith('LL3'))).toBe(false);
    expect(adapted.overlapped.get('LL1')).toEqual(['LL3']);
    expect(adapted.flatLines.map((l) => l.id)).toContain('L4');
  });

  it('una boquilla dibujada sobre un equipo con figura lleva la tubería al borde del equipo, de frente', () => {
    // T1 (tanque) ocupa x 65–95 del dibujo; su boquilla N1 está a la derecha y la tubería P2 llega desde x = 120
    const nozzle: ComponentDto = { ...component('N1', 'symbol:NOZZLE', 96, 25, 3), nozzleOf: 'T1', nozzleDirection: [1, 0] };
    const withNozzle: DrawingScene = {
      ...scene,
      components: [...scene.components, nozzle],
      pipes: [
        ...scene.pipes,
        { ...scene.pipes[0], id: 'P2', vertices: [[120, 25], [98, 25]], start: { point: [120, 25], kind: 'open', connectsTo: null }, end: { point: [98, 25], kind: 'insert', connectsTo: 'N1' } },
      ],
    };
    const adapted = adaptDrawingScene(withNozzle, assignment(), { includeTexts: false });
    // Borde derecho del tanque: x = 95·4 = 380; y = (50 − 25)·4 = 100
    expect(adapted.nozzles).toEqual([expect.objectContaining({ id: 'N1', ownerId: 'T1', attach: { x: 380, y: 100 }, direction: { x: 1, y: -0 } })]);
    expect(adapted.diagram.arrows.find((a) => a.id === 'P2')?.end).toEqual({ x: 380, y: 100 });

    // Si el equipo no tiene figura, la boquilla vuelve a ser un componente que se atraviesa
    const voidOwner = adaptDrawingScene(withNozzle, assignment({ groups: { 'symbol:GATE': 'valvula' } }), { includeTexts: false });
    expect(voidOwner.nozzles).toEqual([]);
  });

  it('una tubería con sentido del flujo declara entrada y salida (punta); una línea suelta no', () => {
    const directed: DrawingScene = { ...scene, pipes: scene.pipes.map((p) => ({ ...p, directed: true })) };
    const adapted = adaptDrawingScene(directed, assignment({ groups: { 'symbol:TANK': 'tanque' } }), { includeTexts: false });
    expect(adapted.diagram.arrows.find((a) => a.id === 'P1')?.hasHead).toBe(true);
    expect(adapted.diagram.arrows.find((a) => a.id === 'LL1')?.hasHead).toBe(false);
  });

  it('una capa de señal da tubos finos que no cuentan como proceso; con rol línea, la tubería de Plant es un trazo plano', () => {
    const signal = adaptDrawingScene(scene, assignment({ layerRoles: { Process: 'signal' } }), { includeTexts: false });
    const p1 = signal.diagram.arrows.filter((a) => a.id.startsWith('P1'));
    expect(p1.length).toBeGreaterThan(0);
    expect(p1.every((a) => a.strokeWidth === SIGNAL_STROKE_PX && signal.isSignal(a.id))).toBe(true);
    expect(signal.isSignal('LL3')).toBe(false);

    const flat = adaptDrawingScene(scene, assignment({ layerRoles: { Process: 'line' } }), { includeTexts: false });
    expect(flat.diagram.arrows.some((a) => a.id.startsWith('P1'))).toBe(false);
    expect(flat.flatLines.map((l) => l.id)).toContain('P1');
  });
});

describe('toRotation3d', () => {
  it('redondea a múltiplos de 90° en [0, 360)', () => {
    expect(toRotation3d(0)).toBe(0);
    expect(toRotation3d(Math.PI / 2)).toBe(90);
    expect(toRotation3d(Math.PI)).toBe(180);
    expect(toRotation3d(-Math.PI / 2)).toBe(270);
    expect(toRotation3d(0.1)).toBe(0);
    expect(toRotation3d(2 * Math.PI)).toBe(0);
  });
});
