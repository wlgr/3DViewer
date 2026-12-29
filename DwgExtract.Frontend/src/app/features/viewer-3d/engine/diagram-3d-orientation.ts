import type { EquipmentConnection } from '../../../shared/diagram-3d/diagram-topology.models';
import type { Size3 } from './diagram-3d-layout';

/** Rol de una boquilla del modelo: entrada, salida o cualquiera (válvulas, pozos). */
export type PortRole = 'in' | 'out' | 'any';

/** Giros posibles de un equipo sobre su eje vertical, en grados (como rotation.y de three, antihorario visto desde arriba). */
export type EquipmentRotation = 0 | 90 | 180 | 270;

/** Boquilla de un modelo, sin escalar ni girar: posición respecto del centro de su base y dirección hacia afuera. */
export interface ModelPort {
  name: string;
  role: PortRole;
  index: number;
  position: Size3;
  direction: Size3;
}

export interface PortAssignment {
  connection: EquipmentConnection;
  /** Boquilla asignada; null si hay más conexiones que boquillas (la Fase 10 la lleva al cuerpo del equipo). */
  port: ModelPort | null;
  /** La conexión del diagrama tiene el rol contrario al de la boquilla (p. ej. una entrada en la descarga). */
  roleMismatch: boolean;
}

export interface EquipmentOrientation {
  rotation: EquipmentRotation;
  assignments: PortAssignment[];
  /** El dibujo no expresa el flujo a través del equipo (todas sus conexiones con el mismo rol): se ignoraron los roles. */
  rolesIgnored: boolean;
}

/** Nombre de boquilla: termina en port_in_N, port_out_N o port_any_N (con o sin prefijo, p. ej. bomba_port_in_1). */
const PORT_NAME = /port_(in|out|any)_(\d+)$/i;

/** Costos de asignar una conexión a una boquilla (ver plan de la Fase 9). */
const VERTICAL_PORT_COST = 0.5;
const ROLE_MISMATCH_COST = 1.5;
/** Con roles estrictos, un rol cruzado cuesta más que dejar la conexión sin boquilla: se prefiere generar una. */
const STRICT_ROLE_MISMATCH_COST = 100;
const POSITION_COST = 0.2;
/** Una conexión sin boquilla cuesta más que cualquier asignación: se usan todas las boquillas posibles. */
const UNASSIGNED_COST = 4;
/** Cada 90° de giro suma esto: en un empate gana la orientación del ícono. */
const ROTATION_STEP_COST = 0.05;
/** Una boquilla cuya dirección casi no tiene componente horizontal se trata como vertical. */
const MIN_HORIZONTAL = 0.5;
/** Con más boquillas que esto, la asignación óptima es costosa: se asigna paso a paso. */
const MAX_PORTS_FOR_OPTIMAL = 12;

export const ROTATIONS: EquipmentRotation[] = [0, 90, 180, 270];

/** Lee el rol y número de una boquilla por su nombre; null si el objeto no es una boquilla. */
export function parsePortName(name: string): { role: PortRole; index: number } | null {
  const match = name.match(PORT_NAME);
  return match ? { role: match[1].toLowerCase() as PortRole, index: Number(match[2]) } : null;
}

/** Gira un vector sobre el eje vertical, igual que rotation.y de three (antihorario visto desde arriba). */
export function rotateY(v: Size3, degrees: number): Size3 {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.round(Math.cos(angle) * 1e12) / 1e12;
  const sin = Math.round(Math.sin(angle) * 1e12) / 1e12;
  return { x: v.x * cos + v.z * sin, y: v.y, z: -v.x * sin + v.z * cos };
}

/**
 * El diagramador cuenta el giro en sentido horario visto desde arriba (como se ve el 2D); three, en sentido antihorario.
 * La conversión es la misma en ambos sentidos.
 */
export function clockwiseToRotation(degrees: EquipmentRotation): EquipmentRotation {
  return ((360 - degrees) % 360) as EquipmentRotation;
}

/** Medidas del modelo girado: a 90° y 270° se intercambian ancho y profundidad. */
export function rotatedSize(size: Size3, rotation: EquipmentRotation): Size3 {
  return rotation === 90 || rotation === 270 ? { x: size.z, y: size.y, z: size.x } : size;
}

/**
 * Elige el giro del equipo para que sus boquillas miren hacia las tuberías que le llegan, y qué boquilla atiende cada
 * conexión. Sin boquillas o sin conexiones queda como su ícono (0°). Con `fixedRotation` (giro manual del diagramador)
 * solo se elige la boquilla de cada conexión para ese giro.
 */
/**
 * @param strictRoles una entrada nunca va a una boquilla de salida ni al revés (las "any" sirven para ambas): las que no
 *   tengan boquilla de su rol quedan sin asignar, para que el visor genere una.
 */
export function chooseOrientation(
  ports: ModelPort[],
  connections: EquipmentConnection[],
  modelSize: Size3,
  fixedRotation?: EquipmentRotation,
  strictRoles = false,
): EquipmentOrientation {
  if (ports.length === 0 || connections.length === 0) {
    return { rotation: fixedRotation ?? 0, assignments: connections.map((connection) => ({ connection, port: null, roleMismatch: false })), rolesIgnored: false };
  }

  const rolesIgnored = rolesContradictDrawing(ports, connections);
  let best: { total: number; rotation: EquipmentRotation; picks: (number | null)[] } | null = null;
  for (const rotation of fixedRotation === undefined ? ROTATIONS : [fixedRotation]) {
    const costs = connections.map((connection) => ports.map((port) => assignmentCost(connection, port, rotation, modelSize, rolesIgnored, strictRoles)));
    const { total, picks } = ports.length <= MAX_PORTS_FOR_OPTIMAL ? optimalAssignment(costs) : greedyAssignment(costs, ports.length);
    const steps = Math.min(rotation / 90, 4 - rotation / 90);
    const withRotation = total + steps * ROTATION_STEP_COST;
    if (!best || withRotation < best.total - 1e-9) best = { total: withRotation, rotation, picks };
  }

  return {
    rotation: best!.rotation,
    assignments: connections.map((connection, i) => {
      const portIndex = best!.picks[i];
      const port = portIndex === null ? null : ports[portIndex];
      return { connection, port, roleMismatch: !rolesIgnored && !!port && isRoleMismatch(connection, port) };
    }),
    rolesIgnored,
  };
}

/**
 * Por un equipo con entrada y salida el fluido tiene que entrar por un lado y salir por otro. Si el dibujo le pone solo
 * entradas o solo salidas (p. ej. bombas en paralelo dibujadas con flechas de una a la otra), las flechas no expresan
 * el flujo a través de él: sus roles se ignoran y deciden la dirección y la posición de las tuberías.
 */
export function rolesContradictDrawing(ports: ModelPort[], connections: EquipmentConnection[]): boolean {
  const hasInAndOut = ports.some((p) => p.role === 'in') && ports.some((p) => p.role === 'out');
  const firstRole = connections[0]?.role;
  return hasInAndOut && connections.length >= 2 && firstRole !== 'unknown' && connections.every((c) => c.role === firstRole);
}

/**
 * Costo de que la conexión llegue a la boquilla con el equipo girado: dirección (0 si la boquilla mira hacia el tubo,
 * 2 si mira al lado contrario; 0.5 fijo si es vertical), rol cruzado (+1.5) y posición a lo largo del lado (hasta 0.2).
 */
export function assignmentCost(
  connection: EquipmentConnection,
  port: ModelPort,
  rotation: EquipmentRotation,
  modelSize: Size3,
  ignoreRoles = false,
  strictRoles = false,
): number {
  const direction = rotateY(port.direction, rotation);
  const horizontal = Math.hypot(direction.x, direction.z);
  let cost = !ignoreRoles && isRoleMismatch(connection, port) ? (strictRoles ? STRICT_ROLE_MISMATCH_COST : ROLE_MISMATCH_COST) : 0;
  if (horizontal < MIN_HORIZONTAL) return cost + VERTICAL_PORT_COST;

  // outward del diagrama: x del SVG → x, y del SVG → z
  const dot = (direction.x / horizontal) * connection.outward.x + (direction.z / horizontal) * connection.outward.y;
  cost += 1 - dot;

  // Posición a lo largo del lado (0..1), comparada con la de la conexión en el ícono
  const size = rotatedSize(modelSize, rotation);
  const position = rotateY(port.position, rotation);
  const alongZ = connection.side === 'left' || connection.side === 'right';
  const extent = alongZ ? size.z : size.x;
  if (extent > 0) {
    const portOffset = ((alongZ ? position.z : position.x) + extent / 2) / extent;
    cost += POSITION_COST * Math.min(1, Math.abs(portOffset - connection.offset));
  }
  return cost;
}

/** Boquilla colocada en la escena: posición (m) y dirección hacia afuera, con la escala y el giro del equipo aplicados. */
export function placePort(port: ModelPort, placement: { position: Size3; scale: number; rotation: EquipmentRotation }): { position: Size3; direction: Size3 } {
  const scaled = { x: port.position.x * placement.scale, y: port.position.y * placement.scale, z: port.position.z * placement.scale };
  const rotated = rotateY(scaled, placement.rotation);
  return {
    position: { x: placement.position.x + rotated.x, y: placement.position.y + rotated.y, z: placement.position.z + rotated.z },
    direction: rotateY(port.direction, placement.rotation),
  };
}

function isRoleMismatch(connection: EquipmentConnection, port: ModelPort): boolean {
  return (connection.role === 'inlet' && port.role === 'out') || (connection.role === 'outlet' && port.role === 'in');
}

/** Asignación de menor costo total, cada boquilla a lo sumo una vez (programación dinámica sobre las boquillas usadas). */
function optimalAssignment(costs: number[][]): { total: number; picks: (number | null)[] } {
  // best[mask]: menor costo con esas boquillas usadas tras procesar las conexiones vistas, con las elecciones hechas
  let best = new Map<number, { total: number; picks: (number | null)[] }>([[0, { total: 0, picks: [] }]]);
  costs.forEach((row) => {
    const next = new Map<number, { total: number; picks: (number | null)[] }>();
    const consider = (mask: number, total: number, picks: (number | null)[]) => {
      const current = next.get(mask);
      if (!current || total < current.total - 1e-12) next.set(mask, { total, picks });
    };
    best.forEach(({ total, picks }, mask) => {
      consider(mask, total + UNASSIGNED_COST, [...picks, null]);
      row.forEach((cost, port) => {
        if (!(mask & (1 << port))) consider(mask | (1 << port), total + cost, [...picks, port]);
      });
    });
    best = next;
  });
  return [...best.values()].reduce((a, b) => (b.total < a.total - 1e-12 ? b : a));
}

/** Para muchas boquillas: se asigna primero el par conexión–boquilla más barato, y así sucesivamente. */
function greedyAssignment(costs: number[][], portCount: number): { total: number; picks: (number | null)[] } {
  const picks: (number | null)[] = costs.map(() => null);
  const usedPorts = new Set<number>();
  const pairs = costs.flatMap((row, connection) => row.map((cost, port) => ({ connection, port, cost }))).sort((a, b) => a.cost - b.cost);
  let total = 0;
  pairs.forEach(({ connection, port, cost }) => {
    // Un par más caro que dejar la conexión sin boquilla (rol cruzado con roles estrictos) no se asigna
    if (picks[connection] !== null || usedPorts.has(port) || usedPorts.size >= portCount || cost >= UNASSIGNED_COST) return;
    picks[connection] = port;
    usedPorts.add(port);
    total += cost;
  });
  total += picks.filter((p) => p === null).length * UNASSIGNED_COST;
  return { total, picks };
}
