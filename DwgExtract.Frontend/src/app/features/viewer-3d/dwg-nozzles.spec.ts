import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three';
import { EquipmentConnection } from '../../shared/diagram-3d/diagram-topology.models';
import { addGeneratedNozzles, NozzleAnchors, NozzleContext, nozzlePlan, spreadLateral } from './dwg-nozzles';
import type { NozzleBox } from './dwg-pipe-continuity';
import type { EquipmentPlacement } from './engine/diagram-3d-layout';
import { ModelPort } from './engine/diagram-3d-orientation';
import type { PortAnchor } from './engine/diagram-3d-pipe-routing';

const PX_TO_M = 0.05;
const BOTTOM = 0.15;

/** Equipo de 2×2×2 m con centro de base en (10, 0.15, 10) m = (200, 200) px; su modelo es una caja. */
function scene(ports: ModelPort[] = []) {
  const equipment = new Group();
  const holder = new Group();
  holder.name = 'equipment:E';
  holder.userData = { equipmentId: 'E' };
  holder.position.set(10, BOTTOM, 10);
  const body = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial());
  body.position.y = 1;
  holder.add(body);
  equipment.add(holder);
  const placement = {
    id: 'E', name: 'tanque', label: '', hasModel: true, position: { x: 10, y: BOTTOM, z: 10 }, scale: 1, rotation: 0,
    size: { x: 2, y: 2, z: 2 }, pad: null, stackedOn: null, platform: null,
  } as unknown as EquipmentPlacement;
  return { equipment, placement, ports };
}

function anchors(
  s: ReturnType<typeof scene>,
  drawn: NozzleBox[] = [],
  signal: string[] = [],
  orientations: NozzleContext['orientations'] = new Map(),
): NozzleAnchors {
  const ctx: NozzleContext = {
    pxToMeters: PX_TO_M,
    pipeHeight: 0.45,
    placements: new Map([['E', s.placement]]),
    equipment: s.equipment,
    orientations,
    portsOf: () => s.ports,
    drawnNozzles: drawn,
    isSignal: (id) => signal.includes(id),
  };
  return new NozzleAnchors(ctx);
}

function connection(arrowId: string, point: { x: number; y: number }, outward: { x: number; y: number }): EquipmentConnection {
  return { equipmentId: 'E', arrowId, end: 'end', role: 'unknown', side: 'right', offset: 0.5, point, outward, confidence: 'attached' };
}

// Boquilla dibujada en el borde derecho del símbolo (x = 220 px), a media altura
const RIGHT: NozzleBox = { id: 'N', ownerId: 'E', rect: { x: 220, y: 196, width: 8, height: 8 }, attach: { x: 220, y: 200 }, direction: { x: 1, y: 0 } };

describe('NozzleAnchors', () => {
  it('una boquilla dibujada se genera en el mismo costado del modelo, con cuello hasta la brida', () => {
    const s = scene();
    const nozzles = anchors(s, [RIGHT]);
    const anchor = nozzles.anchorFor(connection('a', RIGHT.attach, RIGHT.direction), 0.1) as PortAnchor;
    expect(anchor.kind).toBe('port');
    expect(anchor.direction).toEqual({ x: 1, y: 0, z: 0 });
    // Superficie del modelo en x = 11; cuello de 0,2 m (2 × diámetro, mínimo 0,15)
    expect(anchor.position.x).toBeCloseTo(11.2);
    expect(anchor.position.z).toBeCloseTo(10);
    expect(anchor.position.y).toBeCloseTo(0.65); // 0,45 m de la tubería, subida a la franja baja del modelo (0,15 + 0,25·2)
    expect(nozzles.generated).toHaveLength(1);

    // Otra tubería en la misma boquilla comparte la brida (colector)
    const again = nozzles.anchorFor(connection('b', RIGHT.attach, RIGHT.direction), 0.1);
    expect(again).toBe(anchor);
    expect(nozzles.generated).toHaveLength(1);
    expect(nozzles.statsOf('E')).toEqual({ modelPorts: 0, drawing: 2, model: 0, auto: 0, surface: 0 });
  });

  it('la boquilla del modelo asignada por la orientación va primero; solo la que sobra se genera, y no encima de ella', () => {
    const port: ModelPort = { name: 'tanque_port_in_1', role: 'in', index: 1, position: { x: 1, y: 0.6, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
    const s = scene([port]);
    const a = connection('a', RIGHT.attach, RIGHT.direction);
    const b = connection('b', { x: 220, y: 200.5 }, RIGHT.direction); // otra tubería por el mismo costado, sin boquilla dibujada
    const orientations = new Map([['E', { rotation: 0 as const, rolesIgnored: false, assignments: [{ connection: a, port, roleMismatch: false }, { connection: b, port: null, roleMismatch: false }] }]]);
    const nozzles = anchors(s, [], [], orientations);

    const first = nozzles.anchorFor(a, 0.1) as PortAnchor;
    expect(first.position).toEqual({ x: 11, y: BOTTOM + 0.6, z: 10 });
    expect(nozzles.generated).toHaveLength(0);

    const extra = nozzles.anchorFor(b, 0.1) as PortAnchor;
    expect(nozzles.generated).toHaveLength(1);
    expect(Math.abs(extra.position.z - first.position.z)).toBeGreaterThanOrEqual(0.3 - 1e-9); // separada de la del modelo
    expect(nozzles.statsOf('E')).toEqual({ modelPorts: 1, drawing: 0, model: 1, auto: 1, surface: 0 });
  });

  it('sin boquilla en el dibujo ni en el modelo genera una, separando las del mismo costado', () => {
    const s = scene();
    const nozzles = anchors(s);
    const top = { x: 0, y: -1 };
    const a = nozzles.anchorFor(connection('a', { x: 200, y: 180 }, top), 0.1) as PortAnchor;
    const b = nozzles.anchorFor(connection('b', { x: 200, y: 180 }, top), 0.1) as PortAnchor;
    expect(a.direction).toEqual({ x: 0, y: 0, z: -1 });
    expect(Math.abs(a.position.x - b.position.x)).toBeGreaterThanOrEqual(0.3 - 1e-9); // 3 × diámetro
    expect(nozzles.generated).toHaveLength(2);
    expect(nozzles.statsOf('E')?.auto).toBe(2);
  });

  it('las líneas de señal llegan a la superficie, sin boquilla', () => {
    const s = scene();
    const nozzles = anchors(s, [RIGHT], ['s']);
    expect(nozzles.anchorFor(connection('s', RIGHT.attach, RIGHT.direction), 0.1)?.kind).toBe('surface');
    expect(nozzles.generated).toHaveLength(0);
    expect(nozzles.statsOf('E')?.surface).toBe(1);
  });

  it('los cuellos generados quedan dentro de su equipo, en su lugar del mundo', () => {
    const s = scene();
    const nozzles = anchors(s, [RIGHT]);
    nozzles.anchorFor(connection('a', RIGHT.attach, RIGHT.direction), 0.1);
    addGeneratedNozzles(s.equipment, nozzles.generated);
    const holder = s.equipment.getObjectByName('equipment:E')!;
    const neck = holder.getObjectByName('nozzle:generated') as Mesh;
    expect(neck).toBeDefined();
    neck.geometry.computeBoundingBox();
    const box = neck.geometry.boundingBox!.clone().applyMatrix4(neck.matrixWorld);
    expect(box.max.x).toBeCloseTo(11.2);
    expect(box.min.x).toBeCloseTo(10.97);
  });
});

describe('nozzlePlan y spreadLateral', () => {
  it('conserva la posición relativa a lo largo del costado, sin llegar a la esquina', () => {
    const placement = { position: { x: 10, y: 0, z: 10 }, size: { x: 4, y: 2, z: 2 } };
    // Costado de arriba (−z): a lo largo de x; un punto 1 m a la izquierda del centro
    const plan = nozzlePlan(placement, { x: 180, y: 180 }, { x: 0, y: -1 }, PX_TO_M, 0.45);
    expect(plan.halfLateral).toBe(2);
    expect(Math.abs(plan.lateral)).toBeCloseTo(1);
    // Lejos del borde: se acota al 85 % de la mitad
    const far = nozzlePlan(placement, { x: 400, y: 180 }, { x: 0, y: -1 }, PX_TO_M, 0.45);
    expect(Math.abs(far.lateral)).toBeCloseTo(1.7);
  });

  it('corre la posición hasta dejar el espacio pedido, alternando lados y sin pasar el límite', () => {
    expect(spreadLateral(0, [], 0.3, 1)).toBe(0);
    expect(spreadLateral(0, [0], 0.3, 1)).toBeCloseTo(0.3);
    expect(spreadLateral(0, [0, 0.3], 0.3, 1)).toBeCloseTo(-0.3);
    expect(spreadLateral(0.9, [0.9], 0.3, 1)).toBeCloseTo(0.6);
  });
});
