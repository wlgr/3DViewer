import { BoxGeometry, BufferGeometry, CylinderGeometry, Quaternion, SphereGeometry, Vector3 } from 'three';
import type { Size3 } from './diagram-3d-layout';
import { PipeSegment3 } from './diagram-3d-pipe-path';

/** Dirección en planta (unitaria). */
export interface PlanDirection {
  x: number;
  z: number;
}

/**
 * Pieza de una unión según las direcciones de las tuberías que llegan: te (dos alineadas y una derivación), cruz (dos
 * pares alineados) o colector (cualquier otra combinación). `main` son las dos alineadas que atraviesa el cuerpo.
 */
export interface JunctionFitting {
  kind: 'tee' | 'cross' | 'manifold';
  main: [number, number] | null;
  branches: number[];
}

/** Dos tuberías cuentan como alineadas si se desvían menos de ~10° de quedar opuestas. */
const OPPOSITE_COS = -Math.cos((10 * Math.PI) / 180);

export function classifyJunction(directions: PlanDirection[]): JunctionFitting {
  const all = directions.map((_, i) => i);
  let main: [number, number] | null = null;
  let best = OPPOSITE_COS;
  for (let i = 0; i < directions.length; i++) {
    for (let j = i + 1; j < directions.length; j++) {
      const cos = directions[i].x * directions[j].x + directions[i].z * directions[j].z;
      if (cos <= best) {
        best = cos;
        main = [i, j];
      }
    }
  }
  if (!main) return { kind: 'manifold', main: null, branches: all };
  const branches = all.filter((i) => !main!.includes(i));
  if (branches.length === 1) return { kind: 'tee', main, branches };
  if (branches.length === 2) {
    const [a, b] = branches.map((i) => directions[i]);
    if (a.x * b.x + a.z * b.z <= OPPOSITE_COS) return { kind: 'cross', main, branches };
  }
  return { kind: 'manifold', main, branches };
}

/** Dónde va un soporte: punto del eje del tubo, dirección del tramo en planta y tipo según su altura. */
export interface PipeSupport {
  position: Size3;
  along: PlanDirection;
  /** Durmiente de concreto (tubería baja) o poste de acero con travesaño (tubería elevada). */
  kind: 'sleeper' | 'post';
}

export const SUPPORT_SPACING = 3;
/** Sin soportes tan cerca de los extremos de un tramo recto (ahí están los codos, las uniones y los equipos). */
const SUPPORT_END_MARGIN = 0.5;
/** Tramos más cortos que esto no llevan soporte; hasta un espaciado, uno en el medio. */
const MIN_SUPPORTED_LENGTH = 1.2;
/** Por debajo de esta altura (m, parte inferior del tubo) el soporte es un durmiente; por encima, un poste. */
const SLEEPER_MAX_HEIGHT = 0.8;
/** Las subidas más altas que esto llevan un apoyo bajo su codo inferior. */
const SUPPORTED_RISER = 0.5;
const LEVEL = 1e-3;

/**
 * Soportes de un recorrido: en cada tramo recto horizontal, uno cada SUPPORT_SPACING m (lejos de sus extremos) y, bajo
 * cada subida vertical, uno junto a su codo inferior. Se omiten los que caen sobre un equipo o su losa (`blocked`).
 */
export function pipeSupports(path: PipeSegment3[], radius: number, blocked: (x: number, z: number) => boolean = () => false): PipeSupport[] {
  const supports: PipeSupport[] = [];
  const kindAt = (y: number): PipeSupport['kind'] => (y - radius <= SLEEPER_MAX_HEIGHT ? 'sleeper' : 'post');
  const add = (position: Size3, along: PlanDirection) => {
    if (!blocked(position.x, position.z)) supports.push({ position, along, kind: kindAt(position.y) });
  };

  path.forEach((segment, index) => {
    if (segment.type !== 'line') return;
    const { from, to } = segment;
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const planLength = Math.hypot(dx, dz);

    if (Math.abs(to.y - from.y) < LEVEL) {
      if (planLength < MIN_SUPPORTED_LENGTH) return;
      const along = { x: dx / planLength, z: dz / planLength };
      const usable = planLength - SUPPORT_END_MARGIN * 2;
      const count = usable < SUPPORT_SPACING ? 1 : Math.floor(usable / SUPPORT_SPACING) + 1;
      for (let i = 0; i < count; i++) {
        const distance = count === 1 ? planLength / 2 : SUPPORT_END_MARGIN + (usable * i) / (count - 1);
        add({ x: from.x + along.x * distance, y: from.y, z: from.z + along.z * distance }, along);
      }
      return;
    }

    // Subida o bajada vertical: el apoyo va en su extremo inferior, en la dirección del tramo horizontal vecino
    if (planLength > LEVEL || Math.abs(to.y - from.y) < SUPPORTED_RISER) return;
    const bottom = from.y < to.y ? from : to;
    const neighbor = from.y < to.y ? path[index - 1] : path[index + 1];
    const flat = neighbor ? { x: neighbor.to.x - neighbor.from.x, z: neighbor.to.z - neighbor.from.z } : { x: 1, z: 0 };
    const length = Math.hypot(flat.x, flat.z) || 1;
    add({ ...bottom }, { x: flat.x / length, z: flat.z / length });
  });
  return supports;
}

/** Dónde y cómo va el durmiente prefabricado bajo un tubo (giro en radianes, como rotation.y). */
export interface SleeperTransform {
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scaleY: number;
}

/**
 * Durmiente prefabricado (`assets/precast-concrete-pipe-sleeper-foundation-block.glb`) bajo un tubo: apoyado en el
 * suelo, con su alto ajustado para que la platina de arriba toque la parte inferior del tubo, y cruzado bajo él (el
 * tubo corre a lo largo del eje z del modelo). `model` son su base y su alto (m) tal como vienen en el modelo.
 */
export function sleeperTransform(support: PipeSupport, pipeRadius: number, model: { minY: number; height: number }): SleeperTransform {
  const scaleY = Math.max(0.1, (support.position.y - pipeRadius) / model.height);
  return {
    x: support.position.x,
    y: -model.minY * scaleY,
    z: support.position.z,
    rotationY: Math.atan2(support.along.x, support.along.z),
    scaleY,
  };
}

// --- Geometría ---

const RADIAL_SEGMENTS = 16;
/** Cuerpo de las tes, cruces y colectores: algo más grueso que el tubo, con manguitos de este largo (× radio). */
const BODY_RADIUS_FACTOR = 1.25;
const SLEEVE_LENGTH_FACTOR = 3;
const HUB_RADIUS_FACTOR = 1.5;
/** Bridas: diámetro del doble del tubo (con un mínimo), grosor y cuello que se angosta hacia el tubo (m). */
const FLANGE_RADIUS_FACTOR = 2;
const FLANGE_MIN_EXTRA = 0.04;
const FLANGE_THICKNESS = 0.03;
const FLANGE_NECK = 0.06;
/** Collarín donde el tubo entra a la superficie de un equipo sin boquilla. */
const COLLAR_RADIUS_FACTOR = 1.35;
const COLLAR_LENGTH = 0.04;
/** El tubo penetra este tanto en la superficie (ver SURFACE_PENETRATION del ruteo). */
const SURFACE_DEPTH = 0.02;

const Y_AXIS = new Vector3(0, 1, 0);

/** Cilindro de `length` con su eje en `direction`, centrado en `center` (CylinderGeometry nace sobre el eje y). */
function cylinderAlong(center: Vector3, direction: Vector3, length: number, radiusTop: number, radiusBottom = radiusTop): BufferGeometry {
  const geometry = new CylinderGeometry(radiusTop, radiusBottom, length, RADIAL_SEGMENTS);
  geometry.applyQuaternion(new Quaternion().setFromUnitVectors(Y_AXIS, direction.clone().normalize()));
  geometry.translate(center.x, center.y, center.z);
  return geometry;
}

/**
 * Pieza de la unión: el cuerpo atraviesa las dos tuberías alineadas (te o cruz) y cada derivación lleva su manguito;
 * en un colector, un núcleo con un manguito hacia cada tubería.
 */
export function junctionFittingGeometry(center: Size3, directions: PlanDirection[], pipeRadius: number): BufferGeometry[] {
  const origin = new Vector3(center.x, center.y, center.z);
  const bodyRadius = pipeRadius * BODY_RADIUS_FACTOR;
  const sleeve = pipeRadius * SLEEVE_LENGTH_FACTOR;
  const fitting = classifyJunction(directions);
  const toVector = (d: PlanDirection) => new Vector3(d.x, 0, d.z).normalize();
  const parts: BufferGeometry[] = [];

  if (fitting.main) {
    parts.push(cylinderAlong(origin, toVector(directions[fitting.main[0]]), sleeve * 2, bodyRadius));
  } else {
    const hub = new SphereGeometry(pipeRadius * HUB_RADIUS_FACTOR, RADIAL_SEGMENTS, RADIAL_SEGMENTS / 2);
    hub.translate(origin.x, origin.y, origin.z);
    parts.push(hub);
  }
  fitting.branches.forEach((i) => {
    const direction = toVector(directions[i]);
    parts.push(cylinderAlong(origin.clone().addScaledVector(direction, sleeve / 2), direction, sleeve, bodyRadius));
  });
  return parts;
}

/**
 * Brida en el extremo `point` de un tubo que sigue hacia `outward` (hacia la boquilla): el disco queda justo antes de
 * la cara de la boquilla y el cuello se angosta hacia el tubo. `blind` la cierra (extremo libre del diagrama).
 */
export function flangeGeometry(point: Size3, outward: Size3, pipeRadius: number, blind = false): BufferGeometry[] {
  const at = new Vector3(point.x, point.y, point.z);
  const direction = new Vector3(outward.x, outward.y, outward.z).normalize();
  const flangeRadius = Math.max(pipeRadius * FLANGE_RADIUS_FACTOR, pipeRadius + FLANGE_MIN_EXTRA);
  // Ciega: el disco tapa el extremo; si no, queda antes de la cara de la boquilla
  const discCenter = at.clone().addScaledVector(direction, blind ? FLANGE_THICKNESS / 2 : -FLANGE_THICKNESS / 2);
  const neckCenter = at.clone().addScaledVector(direction, blind ? -FLANGE_NECK / 2 : -FLANGE_THICKNESS - FLANGE_NECK / 2);
  return [
    cylinderAlong(discCenter, direction, FLANGE_THICKNESS, flangeRadius),
    // CylinderGeometry: radio superior en +eje (hacia la brida), inferior hacia el tubo
    cylinderAlong(neckCenter, direction, FLANGE_NECK, pipeRadius * BODY_RADIUS_FACTOR, pipeRadius * 1.05),
  ];
}

/** Collarín donde el tubo entra a la superficie de un equipo (el extremo está un poco dentro de ella). */
export function collarGeometry(point: Size3, outward: Size3, pipeRadius: number): BufferGeometry {
  const direction = new Vector3(outward.x, outward.y, outward.z).normalize();
  const center = new Vector3(point.x, point.y, point.z).addScaledVector(direction, -(SURFACE_DEPTH + COLLAR_LENGTH / 2));
  return cylinderAlong(center, direction, COLLAR_LENGTH, pipeRadius * COLLAR_RADIUS_FACTOR);
}

/** Medidas de los soportes (m). */
const SLEEPER_LENGTH = 0.2;
const SLEEPER_WIDTH = 0.35;
const POST_SIDE = 0.1;
const CROSSBAR_LENGTH = 0.5;
const CROSSBAR_SIDE = 0.08;
const POST_FOOTING = 0.3;
const POST_FOOTING_HEIGHT = 0.1;

/**
 * Piezas de un soporte, separadas por material: durmiente de concreto bajo el tubo, o poste de acero sobre un dado
 * de concreto con un travesaño perpendicular al tubo donde este apoya.
 */
export function supportGeometry(support: PipeSupport, pipeRadius: number): { concrete: BufferGeometry[]; steel: BufferGeometry[] } {
  const { position, along } = support;
  const top = position.y - pipeRadius;
  const angle = Math.atan2(-along.z, along.x);
  const box = (sizeAlong: number, height: number, sizeAcross: number, y: number) => {
    const geometry = new BoxGeometry(sizeAlong, height, sizeAcross);
    geometry.rotateY(angle);
    geometry.translate(position.x, y, position.z);
    return geometry;
  };

  if (support.kind === 'sleeper') return { concrete: [box(SLEEPER_LENGTH, top, SLEEPER_WIDTH, top / 2)], steel: [] };
  const postTop = top - CROSSBAR_SIDE;
  return {
    concrete: [box(POST_FOOTING, POST_FOOTING_HEIGHT, POST_FOOTING, POST_FOOTING_HEIGHT / 2)],
    steel: [
      box(POST_SIDE, postTop - POST_FOOTING_HEIGHT, POST_SIDE, (postTop + POST_FOOTING_HEIGHT) / 2),
      box(CROSSBAR_SIDE, CROSSBAR_SIDE, CROSSBAR_LENGTH, top - CROSSBAR_SIDE / 2),
    ],
  };
}
