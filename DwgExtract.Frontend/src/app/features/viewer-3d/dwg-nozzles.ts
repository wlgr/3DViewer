import { BufferGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Quaternion, Raycaster, Vector3 } from 'three';
import { EquipmentConnection } from '../../shared/diagram-3d/diagram-topology.models';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import type { NozzleBox } from './dwg-pipe-continuity';
import type { EquipmentPlacement, Size3 } from './engine/diagram-3d-layout';
import { EquipmentOrientation, ModelPort, placePort } from './engine/diagram-3d-orientation';
import { EndAnchor, MIN_STUB, PortAnchor } from './engine/diagram-3d-pipe-routing';

/** Un extremo llega a una boquilla dibujada si su punto coincide con el de la boquilla en el borde del equipo (px). */
const DRAWN_MATCH_PX = 2;
/** El origen del rayo que busca la superficie sale a esta distancia (m) del borde del modelo. */
const RAY_CLEARANCE = 1;
/** Las boquillas generadas no se ubican en los extremos del costado: hasta esta fracción de su mitad. */
const MAX_LATERAL = 0.85;
/** Altura de las boquillas generadas: la de la tubería, dentro de esta franja del alto del modelo (desde abajo). */
const HEIGHT_BAND: [number, number] = [0.25, 0.6];
/** Cuello de una boquilla generada: del modelo a la brida (× diámetro, con un mínimo en m). */
const NECK_FACTOR = 2;
const MIN_NECK = 0.15;
/** El cuello es un poco más grueso que la tubería y se mete un poco en el modelo para verse unido a él. */
const NECK_RADIUS_FACTOR = 1.15;
const NECK_PENETRATION = 0.03;
/** Separación mínima entre boquillas automáticas del mismo costado (× diámetro). */
const AUTO_SPACING_FACTOR = 3;
/** Una boquilla del modelo está en el mismo costado si su dirección forma menos de ~45° con él (coseno). */
const SAME_SIDE_COS = 0.7;
const NOZZLE_COLOR = 0x8a9099;

/** Cómo terminó cada conexión de un equipo (para la ficha del elemento). */
export interface NozzleStats {
  /** Boquillas que trae su modelo (.glb). */
  modelPorts: number;
  /** Tuberías que sobran y llegan a una boquilla generada donde la dibujó el DWG. */
  drawing: number;
  /** Tuberías que llegan a una boquilla del modelo. */
  model: number;
  /** Tuberías sin boquilla en el dibujo ni en el modelo: se generó una boquilla. */
  auto: number;
  /** Líneas de señal o instrumento: llegan a la superficie. */
  surface: number;
}

/** Cuello de una boquilla generada (del modelo a su brida), para dibujarlo dentro del equipo. */
export interface GeneratedNozzle {
  equipmentId: string;
  from: Size3;
  to: Size3;
  radius: number;
}

export interface NozzleContext {
  pxToMeters: number;
  pipeHeight: number;
  placements: ReadonlyMap<string, EquipmentPlacement>;
  /** Grupo de equipos ya construido: cada modelo se llama `equipment:<id>`. */
  equipment: Object3D;
  orientations: ReadonlyMap<string, EquipmentOrientation>;
  /** Boquillas de cada modelo, por nombre de figura. */
  portsOf: (figure: string) => ModelPort[];
  drawnNozzles: readonly NozzleBox[];
  isSignal: (arrowId: string) => boolean;
}

/**
 * Decide en qué termina cada tubería que llega a un equipo:
 * 1. a la boquilla del modelo (.glb) que le asignó la orientación, respetando su rol (entrada, salida o cualquiera);
 * 2. si sobran tuberías de ese rol, a una boquilla generada donde el DWG dibujó la suya (varias tuberías en la misma
 *    boquilla dibujada comparten su brida, como un colector);
 * 3. si tampoco hay boquilla dibujada, a una boquilla generada donde la tubería toca el modelo.
 * Las generadas se separan de las demás del mismo costado (también de las del modelo). Las líneas de señal llegan a la
 * superficie, sin boquilla.
 */
export class NozzleAnchors {
  readonly generated: GeneratedNozzle[] = [];
  private readonly anchors = new Map<string, PortAnchor>();
  private readonly autoLaterals = new Map<string, number[]>();
  private readonly stats = new Map<string, NozzleStats>();
  private readonly raycaster = new Raycaster();
  private readonly drawnByOwner = new Map<string, NozzleBox[]>();

  constructor(private readonly ctx: NozzleContext) {
    for (const nozzle of ctx.drawnNozzles) {
      const list = this.drawnByOwner.get(nozzle.ownerId) ?? [];
      list.push(nozzle);
      this.drawnByOwner.set(nozzle.ownerId, list);
    }
    ctx.equipment.updateMatrixWorld(true);
  }

  statsOf(equipmentId: string): NozzleStats | undefined {
    return this.stats.get(equipmentId);
  }

  get allStats(): ReadonlyMap<string, NozzleStats> {
    return this.stats;
  }

  anchorFor(connection: EquipmentConnection, diameter: number): EndAnchor | null {
    const placement = this.ctx.placements.get(connection.equipmentId);
    if (!placement) return null;
    const stats = this.statsFor(placement);

    if (this.ctx.isSignal(connection.arrowId)) {
      stats.surface++;
      return this.surfaceAnchor(placement);
    }

    // 1. La boquilla del modelo que le asignó la orientación (por rol: in, out o any)
    const assignment = this.ctx.orientations
      .get(connection.equipmentId)
      ?.assignments.find((a) => a.connection.arrowId === connection.arrowId && a.connection.end === connection.end);
    if (assignment?.port && placement.hasModel) {
      stats.model++;
      return { kind: 'port', ...placePort(assignment.port, placement), stub: Math.max(NECK_FACTOR * diameter, MIN_STUB) };
    }

    // 2. Sobra (más tuberías de ese rol que boquillas): se genera una donde la dibujó el DWG, compartida por las tuberías
    // que llegan a ella...
    const drawn = this.drawnNozzleAt(connection);
    if (drawn) {
      stats.drawing++;
      const key = `drawn:${drawn.id}`;
      let anchor = this.anchors.get(key);
      if (!anchor) {
        anchor = this.nozzleAnchor(placement, drawn.attach, drawn.direction, diameter, { spread: true });
        this.anchors.set(key, anchor);
      }
      return anchor;
    }

    // ...o, sin boquilla en el dibujo, donde la tubería toca el modelo
    stats.auto++;
    const key = `auto:${connection.arrowId}:${connection.end}`;
    let anchor = this.anchors.get(key);
    if (!anchor) {
      anchor = this.nozzleAnchor(placement, connection.point, connection.outward, diameter, { spread: true });
      this.anchors.set(key, anchor);
    }
    return anchor;
  }

  private drawnNozzleAt(connection: EquipmentConnection): NozzleBox | null {
    let best: NozzleBox | null = null;
    let bestDistance = DRAWN_MATCH_PX;
    for (const nozzle of this.drawnByOwner.get(connection.equipmentId) ?? []) {
      const d = Math.hypot(nozzle.attach.x - connection.point.x, nozzle.attach.y - connection.point.y);
      if (d <= bestDistance) (best = nozzle), (bestDistance = d);
    }
    return best;
  }

  /** Boquilla en el costado `direction` del modelo, a la altura de `pointPx` a lo largo de ese costado. */
  private nozzleAnchor(
    placement: EquipmentPlacement,
    pointPx: DiagramPoint,
    directionPx: DiagramPoint,
    diameter: number,
    options: { spread?: boolean },
  ): PortAnchor {
    const plan = nozzlePlan(placement, pointPx, directionPx, this.ctx.pxToMeters, this.ctx.pipeHeight);
    if (options.spread) plan.lateral = this.spread(placement, plan, diameter);
    const stub = Math.max(NECK_FACTOR * diameter, MIN_STUB);
    const surface = this.surfacePoint(placement, plan);

    const neck = Math.max(NECK_FACTOR * diameter, MIN_NECK);
    const position = add(surface, scale(plan.direction, neck));
    this.generated.push({
      equipmentId: placement.id,
      from: add(surface, scale(plan.direction, -NECK_PENETRATION)),
      to: position,
      radius: (diameter / 2) * NECK_RADIUS_FACTOR,
    });
    return { kind: 'port', position, direction: plan.direction, stub };
  }

  /** Separa las boquillas generadas del mismo costado de las otras generadas y de las del modelo, para que no se monten. */
  private spread(placement: EquipmentPlacement, plan: NozzlePlan, diameter: number): number {
    const side = `${placement.id}:${Math.round(plan.direction.x)}:${Math.round(plan.direction.z)}`;
    let taken = this.autoLaterals.get(side);
    if (!taken) {
      taken = this.modelPortLaterals(placement, plan);
      this.autoLaterals.set(side, taken);
    }
    const gap = AUTO_SPACING_FACTOR * diameter;
    const lateral = spreadLateral(plan.lateral, taken, gap, plan.halfLateral * MAX_LATERAL);
    taken.push(lateral);
    return lateral;
  }

  /** Posición a lo largo del costado de las boquillas del modelo que salen por él. */
  private modelPortLaterals(placement: EquipmentPlacement, plan: NozzlePlan): number[] {
    if (!placement.hasModel) return [];
    return this.ctx
      .portsOf(placement.name)
      .map((port) => placePort(port, placement))
      .filter(({ direction }) => {
        const horizontal = Math.hypot(direction.x, direction.z);
        return horizontal > 1e-6 && (direction.x * plan.direction.x + direction.z * plan.direction.z) / horizontal >= SAME_SIDE_COS;
      })
      .map(({ position }) => (position.x - placement.position.x) * plan.lateralAxis.x + (position.z - placement.position.z) * plan.lateralAxis.z);
  }

  /** Punto de la superficie del modelo: rayo horizontal desde afuera hacia el costado; si no toca, la cara de su caja. */
  private surfacePoint(placement: EquipmentPlacement, plan: NozzlePlan): Size3 {
    const target = this.ctx.equipment.getObjectByName(`equipment:${placement.id}`);
    const base = add(placement.position, scale(plan.lateralAxis, plan.lateral));
    const heights = [plan.height, placement.position.y + placement.size.y / 2];
    for (const y of target ? heights : []) {
      const origin = add({ ...base, y }, scale(plan.direction, plan.halfDepth + RAY_CLEARANCE));
      this.raycaster.set(new Vector3(origin.x, origin.y, origin.z), new Vector3(-plan.direction.x, 0, -plan.direction.z));
      const hit = this.raycaster.intersectObject(target!, true)[0];
      if (hit) return { x: hit.point.x, y, z: hit.point.z };
    }
    return add({ ...base, y: plan.height }, scale(plan.direction, plan.halfDepth));
  }

  private surfaceAnchor(placement: EquipmentPlacement): EndAnchor {
    const target = this.ctx.equipment.getObjectByName(`equipment:${placement.id}`);
    const { position, size } = placement;
    return {
      kind: 'surface',
      center: position,
      modelBox: { minX: position.x - size.x / 2, maxX: position.x + size.x / 2, minZ: position.z - size.z / 2, maxZ: position.z + size.z / 2 },
      hit: (from, direction) => {
        if (!target) return null;
        this.raycaster.set(new Vector3(from.x, from.y, from.z), new Vector3(direction.x, direction.y, direction.z));
        const hit = this.raycaster.intersectObject(target, true)[0];
        return hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null;
      },
    };
  }

  private statsFor(placement: EquipmentPlacement): NozzleStats {
    let stats = this.stats.get(placement.id);
    if (!stats) {
      stats = { modelPorts: placement.hasModel ? this.ctx.portsOf(placement.name).length : 0, drawing: 0, model: 0, auto: 0, surface: 0 };
      this.stats.set(placement.id, stats);
    }
    return stats;
  }
}

/** Dónde va una boquilla sobre el modelo, en planta: costado, posición a lo largo de él y altura. */
export interface NozzlePlan {
  /** Hacia afuera del modelo (horizontal, unitaria). */
  direction: Size3;
  /** Eje a lo largo del costado (horizontal, unitario). */
  lateralAxis: Size3;
  /** Posición a lo largo del costado, desde el centro del modelo (m). */
  lateral: number;
  /** Mitad del modelo a lo largo del costado y en la dirección de la boquilla (m). */
  halfLateral: number;
  halfDepth: number;
  height: number;
}

/**
 * Lleva un punto del borde del símbolo (px) al costado correspondiente del modelo: misma dirección y la misma posición
 * relativa a lo largo del costado, acotada para no caer en las esquinas. La altura es la de la tubería, dentro de la
 * franja media-baja del modelo.
 */
export function nozzlePlan(placement: Pick<EquipmentPlacement, 'position' | 'size'>, pointPx: DiagramPoint, directionPx: DiagramPoint, pxToMeters: number, pipeHeight: number): NozzlePlan {
  const length = Math.hypot(directionPx.x, directionPx.y) || 1;
  const direction = { x: directionPx.x / length, y: 0, z: directionPx.y / length };
  const lateralAxis = { x: -direction.z, y: 0, z: direction.x };
  const { position, size } = placement;
  const half = (axis: Size3) => (Math.abs(axis.x) * size.x + Math.abs(axis.z) * size.z) / 2;
  const halfLateral = half(lateralAxis);
  const offset = { x: pointPx.x * pxToMeters - position.x, y: 0, z: pointPx.y * pxToMeters - position.z };
  const limit = halfLateral * MAX_LATERAL;
  const lateral = Math.min(Math.max(offset.x * lateralAxis.x + offset.z * lateralAxis.z, -limit), limit);
  const bottom = position.y;
  const height = Math.min(Math.max(pipeHeight, bottom + HEIGHT_BAND[0] * size.y), bottom + HEIGHT_BAND[1] * size.y);
  return { direction, lateralAxis, lateral, halfLateral, halfDepth: half(direction), height };
}

/** Corre una posición a lo largo del costado hasta que quede a `gap` de las ya ocupadas (alternando lados), sin pasar `limit`. */
export function spreadLateral(wanted: number, taken: readonly number[], gap: number, limit: number): number {
  const free = (v: number) => taken.every((t) => Math.abs(t - v) >= gap - 1e-9);
  if (free(wanted)) return wanted;
  for (let step = 1; step <= 2 * taken.length + 2; step++) {
    for (const sign of [1, -1]) {
      const candidate = wanted + sign * step * gap;
      if (Math.abs(candidate) <= limit + 1e-9 && free(candidate)) return candidate;
    }
  }
  return wanted;
}

/** Cuellos de las boquillas generadas, agregados a su equipo (se tiñen y seleccionan con él). */
export function addGeneratedNozzles(equipment: Group, nozzles: readonly GeneratedNozzle[]): void {
  if (nozzles.length === 0) return;
  const material = new MeshStandardMaterial({ color: NOZZLE_COLOR, metalness: 0.6, roughness: 0.4 });
  equipment.updateMatrixWorld(true);
  for (const nozzle of nozzles) {
    const owner = equipment.getObjectByName(`equipment:${nozzle.equipmentId}`);
    if (!owner) continue;
    const mesh = new Mesh(neckGeometry(nozzle), material);
    mesh.name = 'nozzle:generated';
    mesh.castShadow = true;
    equipment.add(mesh);
    owner.attach(mesh); // conserva la posición en el mundo bajo la escala y el giro del modelo
  }
}

function neckGeometry(nozzle: GeneratedNozzle): BufferGeometry {
  const from = new Vector3(nozzle.from.x, nozzle.from.y, nozzle.from.z);
  const to = new Vector3(nozzle.to.x, nozzle.to.y, nozzle.to.z);
  const axis = to.clone().sub(from);
  const geometry = new CylinderGeometry(nozzle.radius, nozzle.radius, axis.length(), 16);
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()));
  const center = from.add(to).multiplyScalar(0.5);
  geometry.translate(center.x, center.y, center.z);
  return geometry;
}

const add = (a: Size3, b: Size3): Size3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: Size3, k: number): Size3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
