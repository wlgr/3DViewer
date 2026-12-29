import { DiagramImage2D, GROUND_POSITION_3D } from '../../shared/diagram-3d/diagram-svg.models';
import { ConnectionSide, EquipmentConnection } from '../../shared/diagram-3d/diagram-topology.models';
import { computeOrientations } from './dwg-orientation';
import { ModelPort } from './engine/diagram-3d-orientation';

const OUTWARD: Record<ConnectionSide, { x: number; y: number }> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

function connection(arrowId: string, side: ConnectionSide): EquipmentConnection {
  // Las tuberías del DWG no tienen punta: rol desconocido
  return { equipmentId: 'V', arrowId, end: 'end', role: 'unknown', side, offset: 0.5, point: { x: 0, y: 0 }, outward: OUTWARD[side], confidence: 'attached' };
}

/** Como valvula.glb: dos boquillas sin sentido fijo, a −X y +X. */
const VALVE_PORTS: ModelPort[] = [
  { name: 'valvula_port_any_1', role: 'any', index: 1, position: { x: -0.22, y: 0.3, z: 0 }, direction: { x: -1, y: 0, z: 0 } },
  { name: 'valvula_port_any_2', role: 'any', index: 2, position: { x: 0.22, y: 0.3, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
];
const SIZE = { x: 0.44, y: 0.69, z: 0.32 };

function image(name: string, rotation3d: DiagramImage2D['rotation3d'] = 0): DiagramImage2D {
  return {
    id: 'V', name, kind: 'equipment', rect: { x: 0, y: 0, width: 40, height: 20 }, center: { x: 20, y: 10 },
    activeId: null, label: '', value: '', position3d: GROUND_POSITION_3D, rotation3d,
  };
}

describe('computeOrientations', () => {
  it('con boquillas y tuberías arriba y abajo, gira el modelo 90° y asigna una boquilla a cada una', () => {
    const templates = new Map([['valvula', { ports: VALVE_PORTS, size: SIZE }]]);
    const byEquipment = new Map([['V', [connection('a', 'top'), connection('b', 'bottom')]]]);
    const result = computeOrientations([image('valvula')], templates, { byEquipment }).get('V')!;
    expect(result.rotation % 180).toBe(90);
    expect(result.assignments.map((a) => a.port?.name).sort()).toEqual(['valvula_port_any_1', 'valvula_port_any_2']);
  });

  it('las boquillas mandan sobre el giro del símbolo', () => {
    const templates = new Map([['valvula', { ports: VALVE_PORTS, size: SIZE }]]);
    const byEquipment = new Map([['V', [connection('a', 'left'), connection('b', 'right')]]]);
    // El símbolo dice 90° pero las tuberías llegan por los lados: queda alineada con ellas
    const result = computeOrientations([image('valvula', 90)], templates, { byEquipment }).get('V')!;
    expect(result.rotation % 180).toBe(0);
  });

  it('sin boquillas conserva el giro del símbolo y las tuberías van a la superficie', () => {
    const templates = new Map([['tanque', { ports: [], size: SIZE }]]);
    const byEquipment = new Map([['V', [connection('a', 'left')]]]);
    const result = computeOrientations([image('tanque', 90)], templates, { byEquipment }).get('V')!;
    expect(result.rotation).toBe(270); // 90° horario del símbolo = 270° antihorario de three
    expect(result.assignments.map((a) => a.port)).toEqual([null]);
  });

  it('con boquillas pero sin tuberías conserva el giro del símbolo', () => {
    const templates = new Map([['valvula', { ports: VALVE_PORTS, size: SIZE }]]);
    const result = computeOrientations([image('valvula', 180)], templates, { byEquipment: new Map() }).get('V')!;
    expect(result.rotation).toBe(180);
    expect(result.assignments).toEqual([]);
  });
});

describe('computeOrientations: boquillas dibujadas y señales', () => {
  const templates = new Map([['valvula', { ports: VALVE_PORTS, size: SIZE }]]);

  it('con roles estrictos una entrada no ocupa una boquilla de salida: queda sin boquilla para generarle una', () => {
    const ports: ModelPort[] = [
      { name: 't_port_in_1', role: 'in', index: 1, position: { x: -0.22, y: 0.3, z: 0 }, direction: { x: -1, y: 0, z: 0 } },
      { name: 't_port_out_1', role: 'out', index: 1, position: { x: 0.22, y: 0.3, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
    ];
    const tpl = new Map([['t', { ports, size: SIZE }]]);
    const inlet = (id: string, side: ConnectionSide): EquipmentConnection => ({ ...connection(id, side), role: 'inlet' });
    const outlet = (id: string, side: ConnectionSide): EquipmentConnection => ({ ...connection(id, side), end: 'start', role: 'outlet' });
    // Dos entradas y una salida: una entrada y la salida usan las boquillas del modelo; la otra entrada sobra
    const byEquipment = new Map([['V', [inlet('a', 'left'), inlet('b', 'left'), outlet('c', 'right')]]]);
    const strict = computeOrientations([image('t')], tpl, { byEquipment }, { strictRoles: true }).get('V')!;
    const byArrow = Object.fromEntries(strict.assignments.map((a) => [a.connection.arrowId, a.port?.role ?? null]));
    expect(byArrow['c']).toBe('out');
    expect([byArrow['a'], byArrow['b']].sort()).toEqual(['in', null]);
    expect(strict.assignments.some((a) => a.roleMismatch)).toBe(false);

    // Sin roles estrictos (comportamiento del motor original) la entrada que sobra ocupa la boquilla de salida si está libre
    const twoInlets = new Map([['V', [inlet('a', 'left'), inlet('b', 'right'), outlet('c', 'left')]]]);
    const loose = computeOrientations([image('t')], tpl, { byEquipment: twoInlets }).get('V')!;
    expect(loose.assignments.filter((a) => a.port).length).toBe(2);
  });

  it('las líneas de señal no ocupan boquillas del modelo', () => {
    const byEquipment = new Map([['V', [connection('a', 'left'), connection('s', 'right'), connection('b', 'right')]]]);
    const result = computeOrientations([image('valvula')], templates, { byEquipment }, { isSignal: (id) => id === 's' }).get('V')!;
    const byArrow = Object.fromEntries(result.assignments.map((a) => [a.connection.arrowId, a.port?.name ?? null]));
    expect(byArrow['s']).toBeNull();
    expect(byArrow['a']).not.toBeNull();
    expect(byArrow['b']).not.toBeNull();
  });
});
