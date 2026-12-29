import { DiagramArrow2D, DiagramImage2D, DiagramImageKind, DiagramPoint, DiagramScene2D, GROUND_POSITION_3D } from './diagram-svg.models';
import { computeDiagramTopology, rayHitsRect, sideFromDirection } from './diagram-topology';

function image(id: string, kind: DiagramImageKind, x: number, y: number, width = 40, height = 40): DiagramImage2D {
  return {
    id,
    name: id,
    kind,
    rect: { x, y, width, height },
    center: { x: x + width / 2, y: y + height / 2 },
    activeId: null,
    label: id,
    value: '',
    position3d: GROUND_POSITION_3D,
  };
}

/** Flecha de rectas por los puntos dados. */
function arrow(id: string, points: DiagramPoint[], hasHead = true): DiagramArrow2D {
  return {
    id,
    segments: points.slice(1).map((to, i) => ({ type: 'line' as const, from: points[i], to })),
    start: points[0],
    end: points[points.length - 1],
    hasHead,
    color: '#000000',
    strokeWidth: 1,
    activeId: null,
  };
}

function scene(images: DiagramImage2D[], arrows: DiagramArrow2D[]): DiagramScene2D {
  return { viewBox: null, contentBounds: null, images, arrows, warnings: [] };
}

// Bomba en x 0..40, tanque en x 200..240, ambos en y 0..40
const PUMP = image('bomba', 'equipment', 0, 0);
const TANK = image('tanque', 'equipment', 200, 0);

describe('diagram-topology: conexión con equipos', () => {
  it('inicio dentro de un ícono y punta a 1 px de otro: salida y entrada pegadas', () => {
    const topology = computeDiagramTopology(scene([PUMP, TANK], [arrow('a', [{ x: 39, y: 20 }, { x: 199, y: 20 }])]));
    expect(topology.connections).toEqual([
      expect.objectContaining({ equipmentId: 'bomba', end: 'start', role: 'outlet', side: 'right', confidence: 'attached', offset: 0.5 }),
      expect.objectContaining({ equipmentId: 'tanque', end: 'end', role: 'inlet', side: 'left', confidence: 'attached', offset: 0.5 }),
    ]);
    expect(topology.byEquipment.get('tanque')!.length).toBe(1);
    expect(topology.freeEnds).toEqual([]);
  });

  it('punta a 15 px que apunta al ícono: conexión deducida', () => {
    // Llega desde abajo hacia el tanque y se queda 15 px antes
    const topology = computeDiagramTopology(scene([TANK], [arrow('a', [{ x: 220, y: 200 }, { x: 220, y: 55 }])]));
    expect(topology.connections).toEqual([expect.objectContaining({ equipmentId: 'tanque', side: 'bottom', confidence: 'inferred', role: 'inlet' })]);
  });

  it('punta en diagonal a 15 px que apunta al ícono: también deducida', () => {
    // Como las líneas de "SALTO A": llega en diagonal y el rayo toca el ícono a unos 22 px
    const topology = computeDiagramTopology(scene([TANK], [arrow('a', [{ x: 150, y: 110 }, { x: 193, y: 54 }])]));
    expect(topology.connections).toEqual([expect.objectContaining({ equipmentId: 'tanque', confidence: 'inferred' })]);
  });

  it('a la misma distancia pero pasando de largo: extremo libre', () => {
    const topology = computeDiagramTopology(scene([TANK], [arrow('a', [{ x: 100, y: 55 }, { x: 220, y: 55 }])]));
    expect(topology.connections).toEqual([]);
    expect(topology.freeEnds.length).toBe(2);
  });

  it('con dos íconos cerca gana el más cercano', () => {
    const near = image('cerca', 'equipment', 100, 0);
    const far = image('lejos', 'equipment', 100, 43);
    const topology = computeDiagramTopology(scene([near, far], [arrow('a', [{ x: 0, y: 41 }, { x: 99, y: 41 }])]));
    expect(topology.connections.find((c) => c.end === 'end')!.equipmentId).toBe('cerca');
  });

  it('sin cabeza no se sabe el sentido', () => {
    const topology = computeDiagramTopology(scene([PUMP, TANK], [arrow('a', [{ x: 40, y: 20 }, { x: 200, y: 20 }], false)]));
    expect(topology.connections.map((c) => c.role)).toEqual(['unknown', 'unknown']);
  });

  it('el lado sale de la dirección aunque el extremo quede dentro del ícono', () => {
    // Sale de la bomba hacia abajo desde dentro del ícono, cerca de su borde derecho
    const topology = computeDiagramTopology(scene([PUMP], [arrow('a', [{ x: 38, y: 30 }, { x: 38, y: 120 }])]));
    expect(topology.connections[0]).toMatchObject({ side: 'bottom', role: 'outlet' });
    expect(topology.connections[0].offset).toBeCloseTo(38 / 40);
  });

  it('un retorno que sale y vuelve al mismo equipo aparece como salida y entrada', () => {
    const topology = computeDiagramTopology(
      scene([PUMP], [arrow('a', [{ x: 40, y: 10 }, { x: 80, y: 10 }, { x: 80, y: 30 }, { x: 41, y: 30 }])]),
    );
    expect(topology.byEquipment.get('bomba')!.map((c) => c.role).sort()).toEqual(['inlet', 'outlet']);
  });
});

describe('diagram-topology: tuberías y anotaciones', () => {
  it('una flecha de un texto a un cuadro de medición es anotación y no tubería', () => {
    const text = image('texto', 'text', 0, 100, 60, 20);
    const box = image('medicion', 'measurement', 200, 100, 60, 20);
    const topology = computeDiagramTopology(scene([text, box], [arrow('a', [{ x: 61, y: 110 }, { x: 199, y: 110 }])]));
    expect([...topology.annotationArrowIds]).toEqual(['a']);
    expect(topology.pipeArrowIds.size).toBe(0);
    expect(topology.connections).toEqual([]);
  });

  it('una flecha de un equipo a un cuadro de medición también es anotación', () => {
    const box = image('medicion', 'measurement', 200, 100, 60, 20);
    const topology = computeDiagramTopology(scene([PUMP, box], [arrow('a', [{ x: 20, y: 40 }, { x: 20, y: 110 }, { x: 199, y: 110 }])]));
    expect(topology.annotationArrowIds.has('a')).toBe(true);
  });

  it('una flecha de un texto (p. ej. "MACROFOSA") a un equipo es tubería', () => {
    const text = image('macrofosa', 'text', 0, 200, 80, 20);
    const topology = computeDiagramTopology(scene([text, PUMP], [arrow('a', [{ x: 20, y: 199 }, { x: 20, y: 41 }])]));
    expect(topology.pipeArrowIds.has('a')).toBe(true);
    expect(topology.connections).toEqual([expect.objectContaining({ equipmentId: 'bomba', role: 'inlet', side: 'bottom' })]);
    expect(topology.freeEnds).toEqual([expect.objectContaining({ arrowId: 'a', end: 'start' })]);
  });

  it('una flecha suelta en los dos extremos sigue siendo tubería', () => {
    const topology = computeDiagramTopology(scene([], [arrow('a', [{ x: 0, y: 0 }, { x: 100, y: 0 }])]));
    expect(topology.pipeArrowIds.has('a')).toBe(true);
    expect(topology.freeEnds.length).toBe(2);
  });
});

describe('diagram-topology: geometría', () => {
  it('sideFromDirection usa el eje dominante (y del SVG crece hacia abajo)', () => {
    expect(sideFromDirection({ x: -1, y: 0.2 })).toBe('left');
    expect(sideFromDirection({ x: 1, y: 0 })).toBe('right');
    expect(sideFromDirection({ x: 0.1, y: -1 })).toBe('top');
    expect(sideFromDirection({ x: 0, y: 1 })).toBe('bottom');
  });

  it('rayHitsRect respeta la distancia máxima', () => {
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    expect(rayHitsRect({ x: 5, y: 25 }, { x: 0, y: -1 }, rect, 20)).toBe(true);
    expect(rayHitsRect({ x: 5, y: 25 }, { x: 0, y: -1 }, rect, 10)).toBe(false);
    expect(rayHitsRect({ x: 5, y: 25 }, { x: 0, y: 1 }, rect, 20)).toBe(false);
  });
});
