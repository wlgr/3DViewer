import { BufferGeometry, ConeGeometry, Group, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Size3 } from './diagram-3d-layout';
import { PipeSegment3 } from './diagram-3d-pipe-path';

/** Distancia (m) entre flechas a lo largo de un tramo recto. */
export const FLOW_ARROW_SPACING = 6;
/** Tamaño de la flecha respecto del radio del tubo: sobresale de él para verse. */
const ARROW_RADIUS_FACTOR = 2.8;
const ARROW_LENGTH_FACTOR = 8;
/** Un tramo vertical (subida a una boquilla, desvío en un cruce) no lleva flecha. */
const MAX_SLOPE = 0.2;
/** Contrastan con cualquier color de tubería: casi negro si es un dato del plano, casi blanco si es deducido. */
const SURE_COLOR = 0x111827;
const DEDUCED_COLOR = 0xf1f5f9;

/** Tubería con sentido conocido: su recorrido, si el flujo va de su inicio a su fin y si el sentido es seguro. */
export interface FlowPath {
  path: PipeSegment3[];
  forward: boolean;
  sure: boolean;
  radius: number;
}

/** Dónde va cada flecha: centro, dirección unitaria del flujo y tamaño. */
export interface FlowArrowPlacement {
  center: Size3;
  direction: Size3;
  radius: number;
  length: number;
  sure: boolean;
}

/**
 * Flechas que indican hacia dónde va el fluido: conos sobre el eje de cada tubería con sentido conocido, cada
 * {@link FLOW_ARROW_SPACING} m en sus tramos rectos horizontales (al menos una por tramo donde quepa), oscuras si el
 * sentido es un dato del plano y claras si es deducido. No se seleccionan: la capa no participa del clic.
 */
export function buildFlowArrowsGroup(paths: readonly FlowPath[]): Group {
  const group = new Group();
  group.name = 'flow';
  const parts = { sure: [] as BufferGeometry[], deduced: [] as BufferGeometry[] };
  for (const placement of placeFlowArrows(paths)) {
    const cone = new ConeGeometry(placement.radius, placement.length, 16);
    cone.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(placement.direction.x, placement.direction.y, placement.direction.z)));
    cone.translate(placement.center.x, placement.center.y, placement.center.z);
    (placement.sure ? parts.sure : parts.deduced).push(cone);
  }
  const add = (list: BufferGeometry[], color: number, name: string) => {
    if (list.length === 0) return;
    const geometry = mergeGeometries(list);
    list.forEach((g) => g.dispose());
    if (!geometry) return;
    const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 }));
    mesh.name = name;
    mesh.castShadow = false;
    group.add(mesh);
  };
  add(parts.sure, SURE_COLOR, 'flow:sure');
  add(parts.deduced, DEDUCED_COLOR, 'flow:deduced');
  return group;
}

/** Posiciones de las flechas (sin geometría, para poder probarlas). */
export function placeFlowArrows(paths: readonly FlowPath[]): FlowArrowPlacement[] {
  const result: FlowArrowPlacement[] = [];
  for (const { path, forward, sure, radius } of paths) {
    const arrowRadius = radius * ARROW_RADIUS_FACTOR;
    const length = radius * ARROW_LENGTH_FACTOR;
    for (const segment of path) {
      if (segment.type !== 'line') continue;
      const d = { x: segment.to.x - segment.from.x, y: segment.to.y - segment.from.y, z: segment.to.z - segment.from.z };
      const horizontal = Math.hypot(d.x, d.z);
      const total = Math.hypot(d.x, d.y, d.z);
      if (total < length * 3 || Math.abs(d.y) > horizontal * MAX_SLOPE) continue;
      const sign = forward ? 1 : -1;
      const direction = { x: (d.x / total) * sign, y: (d.y / total) * sign, z: (d.z / total) * sign };
      const count = Math.max(1, Math.floor(total / FLOW_ARROW_SPACING));
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        result.push({
          center: { x: segment.from.x + d.x * t, y: segment.from.y + d.y * t, z: segment.from.z + d.z * t },
          direction,
          radius: arrowRadius,
          length,
          sure,
        });
      }
    }
  }
  return result;
}
