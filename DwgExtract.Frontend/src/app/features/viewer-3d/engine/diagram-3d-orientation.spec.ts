import { Group, Object3D, Vector3 } from 'three';
import { ConnectionRole, ConnectionSide, EquipmentConnection } from '../../../shared/diagram-3d/diagram-topology.models';
import { readModelPorts } from './diagram-3d-models';
import { chooseOrientation, clockwiseToRotation, ModelPort, parsePortName, placePort, rotateY } from './diagram-3d-orientation';

const OUTWARD: Record<ConnectionSide, { x: number; y: number }> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function connection(arrowId: string, side: ConnectionSide, role: ConnectionRole, offset = 0.5): EquipmentConnection {
  return { equipmentId: 'e', arrowId, end: role === 'outlet' ? 'start' : 'end', role, side, offset, point: { x: 0, y: 0 }, outward: OUTWARD[side], confidence: 'attached' };
}

/** Como bomba.glb: succión a la izquierda (−X) y descarga a la derecha (+X). */
const LOBE_PUMP: ModelPort[] = [
  { name: 'bomba_port_in_1', role: 'in', index: 1, position: { x: -0.36, y: 0.44, z: 0.27 }, direction: { x: -1, y: 0, z: 0 } },
  { name: 'bomba_port_out_1', role: 'out', index: 1, position: { x: 0.36, y: 0.44, z: 0.27 }, direction: { x: 1, y: 0, z: 0 } },
];
const LOBE_SIZE = { x: 0.725, y: 0.878, z: 1.52 };

/** Como bomba1.glb: succión al frente (+Z) y descarga hacia arriba. */
const CENTRIFUGAL: ModelPort[] = [
  { name: 'bomba1_port_in_1', role: 'in', index: 1, position: { x: 0, y: 0.38, z: 0.59 }, direction: { x: 0, y: 0, z: 1 } },
  { name: 'bomba1_port_out_1', role: 'out', index: 1, position: { x: 0, y: 0.99, z: 0.27 }, direction: { x: 0, y: 1, z: 0 } },
];
const CENTRIFUGAL_SIZE = { x: 0.6, y: 0.99, z: 1.5 };

/** Válvula: dos boquillas sin sentido fijo, a izquierda y derecha. */
const VALVE: ModelPort[] = [
  { name: 'valvula_port_any_1', role: 'any', index: 1, position: { x: -0.22, y: 0.3, z: 0 }, direction: { x: -1, y: 0, z: 0 } },
  { name: 'valvula_port_any_2', role: 'any', index: 2, position: { x: 0.22, y: 0.3, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
];
const VALVE_SIZE = { x: 0.44, y: 0.69, z: 0.32 };

describe('diagram-3d-orientation: giro', () => {
  it('entrada por la izquierda y salida por la derecha: queda como su ícono (0°)', () => {
    const result = chooseOrientation(LOBE_PUMP, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet')], LOBE_SIZE);
    expect(result.rotation).toBe(0);
    expect(result.assignments.map((a) => a.port?.name)).toEqual(['bomba_port_in_1', 'bomba_port_out_1']);
  });

  it('entrada por arriba del 2D y salida por abajo: gira 270° (la succión mira hacia −z)', () => {
    const result = chooseOrientation(LOBE_PUMP, [connection('a', 'top', 'inlet'), connection('b', 'bottom', 'outlet')], LOBE_SIZE);
    expect(result.rotation).toBe(270);
    expect(rotateY(LOBE_PUMP[0].direction, 270)).toEqual({ x: 0, y: 0, z: -1 });
  });

  it('entrada por la derecha y salida por la izquierda: gira 180°', () => {
    expect(chooseOrientation(LOBE_PUMP, [connection('a', 'right', 'inlet'), connection('b', 'left', 'outlet')], LOBE_SIZE).rotation).toBe(180);
  });

  it('bomba centrífuga con entrada por la izquierda: la succión (al frente) gira hacia −x y la descarga vertical sirve a cualquier lado', () => {
    const result = chooseOrientation(CENTRIFUGAL, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet')], CENTRIFUGAL_SIZE);
    expect(result.rotation).toBe(270);
    expect(rotateY(CENTRIFUGAL[0].direction, 270)).toEqual({ x: -1, y: 0, z: 0 });
    expect(result.assignments.map((a) => a.port?.name)).toEqual(['bomba1_port_in_1', 'bomba1_port_out_1']);
  });

  it('sin conexiones, o con costos iguales, gana 0°', () => {
    expect(chooseOrientation(LOBE_PUMP, [], LOBE_SIZE).rotation).toBe(0);
    // Válvula simétrica con conexiones a izquierda y derecha: 0° y 180° cuestan lo mismo
    expect(chooseOrientation(VALVE, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet')], VALVE_SIZE).rotation).toBe(0);
  });

  it('sin boquillas no gira y las conexiones quedan sin boquilla', () => {
    const result = chooseOrientation([], [connection('a', 'left', 'inlet')], LOBE_SIZE);
    expect(result.rotation).toBe(0);
    expect(result.assignments[0].port).toBeNull();
  });
});

describe('diagram-3d-orientation: asignación', () => {
  it('las boquillas "any" aceptan entradas y salidas sin rol cruzado', () => {
    const result = chooseOrientation(VALVE, [connection('a', 'right', 'inlet'), connection('b', 'left', 'outlet')], VALVE_SIZE);
    expect(result.assignments.every((a) => a.port && !a.roleMismatch)).toBe(true);
  });

  it('dos conexiones en el mismo lado se ordenan según dónde caen sobre ese lado', () => {
    const ports: ModelPort[] = [
      { name: 'tanque_port_any_1', role: 'any', index: 1, position: { x: -1, y: 1, z: -0.8 }, direction: { x: -1, y: 0, z: 0 } },
      { name: 'tanque_port_any_2', role: 'any', index: 2, position: { x: -1, y: 1, z: 0.8 }, direction: { x: -1, y: 0, z: 0 } },
    ];
    const result = chooseOrientation(ports, [connection('abajo', 'left', 'inlet', 0.9), connection('arriba', 'left', 'inlet', 0.1)], { x: 2, y: 3, z: 2 });
    expect(result.rotation).toBe(0);
    expect(result.assignments.map((a) => [a.connection.arrowId, a.port?.name])).toEqual([
      ['abajo', 'tanque_port_any_2'],
      ['arriba', 'tanque_port_any_1'],
    ]);
  });

  it('con más conexiones que boquillas, las que sobran quedan sin boquilla', () => {
    const result = chooseOrientation(VALVE, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet'), connection('c', 'top', 'inlet')], VALVE_SIZE);
    expect(result.assignments.filter((a) => a.port).length).toBe(2);
    expect(result.assignments.find((a) => !a.port)!.connection.arrowId).toBe('c');
  });

  it('si el dibujo le pone solo salidas a un equipo con entrada y salida, ignora los roles (bombas en paralelo)', () => {
    const result = chooseOrientation(LOBE_PUMP, [connection('a', 'left', 'outlet'), connection('b', 'right', 'outlet')], LOBE_SIZE);
    expect(result.rolesIgnored).toBe(true);
    expect(result.assignments.some((a) => a.roleMismatch)).toBe(false);
    // Sin roles, decide la geometría: cada tubería a la boquilla que mira hacia ella, sin girar
    expect(result.rotation).toBe(0);
    expect(result.assignments.map((a) => a.port?.name)).toEqual(['bomba_port_in_1', 'bomba_port_out_1']);
  });

  it('con roles mezclados, o con boquillas sin sentido, los roles se respetan', () => {
    expect(chooseOrientation(LOBE_PUMP, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet')], LOBE_SIZE).rolesIgnored).toBe(false);
    expect(chooseOrientation(VALVE, [connection('a', 'left', 'inlet'), connection('b', 'right', 'inlet')], VALVE_SIZE).rolesIgnored).toBe(false);
    // Una sola conexión no contradice nada
    expect(chooseOrientation(LOBE_PUMP, [connection('a', 'left', 'outlet')], LOBE_SIZE).rolesIgnored).toBe(false);
  });

  it('con los roles ignorados la bomba centrífuga orienta la succión hacia una de las tuberías', () => {
    const result = chooseOrientation(CENTRIFUGAL, [connection('a', 'left', 'inlet'), connection('b', 'right', 'inlet')], CENTRIFUGAL_SIZE);
    expect(result.rolesIgnored).toBe(true);
    expect([90, 270]).toContain(result.rotation);
    expect(result.assignments.every((a) => a.port)).toBe(true);
  });
});

describe('diagram-3d-orientation: boquillas del modelo', () => {
  it('reconoce los nombres con y sin prefijo e ignora los que no son boquillas', () => {
    expect(parsePortName('bomba_port_in_1')).toEqual({ role: 'in', index: 1 });
    expect(parsePortName('port_out_12')).toEqual({ role: 'out', index: 12 });
    expect(parsePortName('valvula_circular_port_any_2')).toEqual({ role: 'any', index: 2 });
    expect(parsePortName('Industrial_Pump')).toBeNull();
    expect(parsePortName('port_in_1_1')).toBeNull();
  });

  it('lee posición y dirección (eje Y local del Empty, como sale de Blender) respecto del centro de la base', () => {
    const scene = new Group();
    const body = new Object3D();
    const port = new Object3D();
    port.name = 'bomba_port_in_1';
    port.position.set(-0.36, 0.44, 0.27);
    port.rotation.z = Math.PI / 2; // así exporta Blender una flecha que apunta a −X
    body.add(port);
    scene.add(body);

    const [read] = readModelPorts(scene, new Vector3(0, 0.44, -0.11), 0);
    expect(read.role).toBe('in');
    expect(read.position.x).toBeCloseTo(-0.36);
    expect(read.position.y).toBeCloseTo(0.44);
    expect(read.position.z).toBeCloseTo(0.38);
    expect(read.direction.x).toBeCloseTo(-1);
    expect(read.direction.z).toBeCloseTo(0);
  });

  it('coloca la boquilla con la escala y el giro del equipo', () => {
    const placed = placePort(LOBE_PUMP[0], { position: { x: 10, y: 0.15, z: 5 }, scale: 2, rotation: 90 });
    // (−0.36, 0.44, 0.27)·2 girado 90° → (0.54, 0.88, 0.72)
    expect(placed.position.x).toBeCloseTo(10.54);
    expect(placed.position.y).toBeCloseTo(1.03);
    expect(placed.position.z).toBeCloseTo(5.72);
    expect(placed.direction).toEqual({ x: 0, y: 0, z: 1 });
  });
});

describe('diagram-3d-orientation: giro manual', () => {
  it('el giro del diagramador (horario visto desde arriba) se convierte al de three (antihorario)', () => {
    expect([0, 90, 180, 270].map((d) => clockwiseToRotation(d as 0 | 90 | 180 | 270))).toEqual([0, 270, 180, 90]);
  });

  it('con giro fijo solo elige las boquillas, aunque otro giro conviniera más', () => {
    // Entrada por la izquierda y salida por la derecha (lo natural es 0°), pero el usuario fijó 180°
    const result = chooseOrientation(LOBE_PUMP, [connection('a', 'left', 'inlet'), connection('b', 'right', 'outlet')], LOBE_SIZE, 180);
    expect(result.rotation).toBe(180);
    expect(result.assignments.every((a) => a.port)).toBe(true);
    expect(result.assignments.some((a) => a.roleMismatch)).toBe(true);
  });

  it('sin boquillas o sin tuberías, conserva el giro fijo', () => {
    expect(chooseOrientation([], [connection('a', 'left', 'inlet')], LOBE_SIZE, 90).rotation).toBe(90);
    expect(chooseOrientation(LOBE_PUMP, [], LOBE_SIZE, 270).rotation).toBe(270);
  });
});
