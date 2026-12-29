import {
  BufferGeometry,
  CircleGeometry,
  Curve,
  Group,
  InstancedMesh,
  LineCurve3,
  Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  QuadraticBezierCurve3,
  Quaternion,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DiagramPoint } from '../../../shared/diagram-3d/diagram-svg.models';
import { PAD_HEIGHT, Size3 } from './diagram-3d-layout';
import { collarGeometry, flangeGeometry, junctionFittingGeometry, pipeSupports, PlanDirection, sleeperTransform, SleeperTransform, supportGeometry } from './diagram-3d-fittings';
import { ModelTemplate } from './diagram-3d-models';
import { filletPath, PipeSegment3 } from './diagram-3d-pipe-path';

/** Altura del eje de las tuberías sobre el suelo (m): un poco por encima de las losas. */
export const PIPE_CENTER_HEIGHT = PAD_HEIGHT + 0.3;
/** Diámetro de la tubería: grosor de la flecha × k, dentro de este rango (m). */
const MIN_PIPE_DIAMETER = 0.1;
const MAX_PIPE_DIAMETER = 0.6;
/** Radio de los codos que reemplazan las esquinas en ángulo, como múltiplo del diámetro. */
export const BEND_RADIUS_FACTOR = 1.5;
const RADIAL_SEGMENTS = 16;
const CURVE_SEGMENTS = 12;
/** Las flechas negras o blancas son el color por defecto del diagramador: en 3D se ven como acero. */
const STEEL_COLOR = 0x8a9099;

export function pipeDiameter(strokeWidth: number, pxToMeters: number): number {
  return Math.min(MAX_PIPE_DIAMETER, Math.max(MIN_PIPE_DIAMETER, strokeWidth * pxToMeters));
}

/** En qué termina cada extremo de un tubo: define su accesorio (brida, collarín, brida ciega o nada en una unión). */
export type PipeEndKind = 'port' | 'surface' | 'junction' | 'free';

/** Lo que hace falta para dibujar un tubo: su recorrido en metros (ya llevado hasta los equipos) y su aspecto. */
export interface PipeLike {
  id: string;
  path: PipeSegment3[];
  color: string;
  strokeWidth: number;
  activeId: string | null;
  /** Sin dato, los extremos se cierran con una tapa simple. */
  ends?: { start: PipeEndKind | null; end: PipeEndKind | null };
}

/**
 * Pieza de unión, del grosor y color del tubo más grueso que llega a ella. Con las direcciones de las tuberías que
 * llegan es una te, una cruz o un colector; sin ellas, una esfera.
 */
export interface PipeJoint {
  point: DiagramPoint;
  strokeWidth: number;
  color: string;
  directions?: PlanDirection[];
  /** Esquina entre solo dos tubos: una pieza redonda del mismo grosor que cierra el codo, sin cuerpo de te. */
  elbow?: boolean;
}

export interface PipesOptions {
  /** Soportes bajo las tuberías (por defecto, sí). */
  supports?: boolean;
  /** Puntos en planta ocupados por equipos o sus losas: ahí no van soportes. */
  blocked?: (x: number, z: number) => boolean;
  /** Modelo del durmiente prefabricado; sin él (o mientras carga), los durmientes son bloques de concreto simples. */
  sleeper?: ModelTemplate | null;
}

const JOINT_RADIUS_FACTOR = 1.35;
const SUPPORT_CONCRETE_COLOR = 0xb9b4aa;
const SUPPORT_STEEL_COLOR = 0x5b6470;

/**
 * Un tubo por tubería, siguiendo su recorrido, con su brida, collarín o brida ciega en cada extremo; una pieza en
 * cada unión y los soportes que lo sostienen.
 */
export function buildPipesGroup(pipes: PipeLike[], pxToMeters: number, joints: PipeJoint[] = [], options: PipesOptions = {}): Group {
  const group = new Group();
  group.name = 'pipes';
  const materials = new Map<string, MeshStandardMaterial>();
  const supportParts = { concrete: [] as BufferGeometry[], steel: [] as BufferGeometry[] };
  const sleepers: SleeperTransform[] = [];
  const sleeperModel = options.sleeper ? { minY: options.sleeper.minY, height: options.sleeper.size.y } : null;

  joints.forEach((joint, index) => {
    const pipeRadius = pipeDiameter(joint.strokeWidth, pxToMeters) / 2;
    const center = { x: joint.point.x * pxToMeters, y: PIPE_CENTER_HEIGHT, z: joint.point.y * pxToMeters };
    const fitted = !joint.elbow && !!joint.directions && joint.directions.length >= 2;
    const radius = joint.elbow ? pipeRadius : pipeRadius * JOINT_RADIUS_FACTOR;
    const mesh = fitted
      ? mergedMesh(junctionFittingGeometry(center, joint.directions!, pipeRadius), materialFor(joint.color))
      : new Mesh(new SphereGeometry(radius, RADIAL_SEGMENTS, RADIAL_SEGMENTS / 2), materialFor(joint.color));
    if (!mesh) return;
    if (!fitted) mesh.position.set(center.x, center.y, center.z);
    mesh.name = `joint:${index}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  pipes.forEach((run) => {
    const diameter = pipeDiameter(run.strokeWidth, pxToMeters);
    const radius = diameter / 2;
    // Codo en cada esquina, también en los quiebres verticales hacia una boquilla
    const segments = filletPath(run.path, diameter * BEND_RADIUS_FACTOR);
    if (segments.length === 0) return;

    const curves = segments.map((segment) => toCurve(segment));
    const parts: BufferGeometry[] = curves.map(
      (curve, index) => new TubeGeometry(curve, segments[index].type === 'quad' ? CURVE_SEGMENTS : 1, radius, RADIAL_SEGMENTS, false),
    );
    // Accesorio de cada extremo, en la dirección en que sigue el tubo (hacia la boquilla, el equipo o afuera)
    parts.push(...endFitting(curves[0], 0, radius, run.ends?.start), ...endFitting(curves[curves.length - 1], 1, radius, run.ends?.end));

    const pipe = mergedMesh(parts, materialFor(run.color));
    if (!pipe) return;
    pipe.name = `pipe:${run.id}`;
    pipe.userData = { pipeId: run.id, activeId: run.activeId };
    group.add(pipe);

    if (options.supports !== false) {
      pipeSupports(run.path, radius, options.blocked).forEach((support) => {
        if (support.kind === 'sleeper' && sleeperModel) {
          sleepers.push(sleeperTransform(support, radius, sleeperModel));
          return;
        }
        const { concrete, steel } = supportGeometry(support, radius);
        supportParts.concrete.push(...concrete);
        supportParts.steel.push(...steel);
      });
    }
  });

  // Todos los soportes en dos mallas (una por material): son muchos y no se seleccionan ni se tiñen
  const concrete = mergedMesh(supportParts.concrete, new MeshStandardMaterial({ color: SUPPORT_CONCRETE_COLOR, roughness: 0.95 }));
  const steel = mergedMesh(supportParts.steel, new MeshStandardMaterial({ color: SUPPORT_STEEL_COLOR, roughness: 0.55, metalness: 0.45 }));
  if (concrete) group.add(Object.assign(concrete, { name: 'supports:concrete' }));
  if (steel) group.add(Object.assign(steel, { name: 'supports:steel' }));
  if (options.sleeper && sleepers.length) group.add(instancedSleepers(options.sleeper, sleepers));

  return group;

  function materialFor(color: string): MeshStandardMaterial {
    const isDefault = /^(black|white|#000(000)?|#fff(fff)?)$/i.test(color.trim());
    const key = isDefault ? 'steel' : color;
    let material = materials.get(key);
    if (!material) {
      material = isDefault
        ? new MeshStandardMaterial({ color: STEEL_COLOR, metalness: 0.6, roughness: 0.4 })
        : new MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.5 });
      materials.set(key, material);
    }
    return material;
  }
}

function toCurve(segment: PipeSegment3): Curve<Vector3> {
  const at = (p: Size3) => new Vector3(p.x, p.y, p.z);
  return segment.type === 'quad'
    ? new QuadraticBezierCurve3(at(segment.from), at(segment.control), at(segment.to))
    : new LineCurve3(at(segment.from), at(segment.to));
}

/** El concreto del durmiente viene sin color en el modelo (se vería blanco): toma el de los demás soportes. */
const SLEEPER_CONCRETE_MATERIAL = 'Mat_Sleeper_Concrete';

/**
 * Los durmientes prefabricados, una instancia por soporte de cada pieza del modelo (bloque y platina): una llamada de
 * dibujo por pieza aunque sean decenas. No se seleccionan ni se tiñen.
 */
function instancedSleepers(template: ModelTemplate, sleepers: SleeperTransform[]): Group {
  const group = new Group();
  group.name = 'supports:sleepers';
  const concrete = new MeshStandardMaterial({ color: SUPPORT_CONCRETE_COLOR, roughness: 0.95 });
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  const up = new Vector3(0, 1, 0);
  template.scene.updateMatrixWorld(true);
  template.scene.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const material = (mesh.material as Material).name === SLEEPER_CONCRETE_MATERIAL ? concrete : mesh.material;
    const instanced = new InstancedMesh(mesh.geometry, material, sleepers.length);
    sleepers.forEach((sleeper, i) => {
      rotation.setFromAxisAngle(up, sleeper.rotationY);
      matrix.compose(new Vector3(sleeper.x, sleeper.y, sleeper.z), rotation, new Vector3(1, sleeper.scaleY, 1));
      // La pieza puede tener su propia posición dentro del modelo
      instanced.setMatrixAt(i, matrix.clone().multiply(mesh.matrixWorld));
    });
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
    instanced.castShadow = true;
    instanced.receiveShadow = true;
    group.add(instanced);
  });
  return group;
}

/** Une las piezas en una sola malla con sombras (null si no hay piezas); libera las piezas sueltas. */
function mergedMesh(parts: BufferGeometry[], material: MeshStandardMaterial): Mesh | null {
  if (parts.length === 0) return null;
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  if (!geometry) return null;
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Accesorio en un extremo del tubo (t = 0 inicio, t = 1 fin): brida en una boquilla, collarín en la superficie de un
 * equipo, brida ciega en un extremo libre; en una unión, o sin dato, solo la tapa que evita ver el tubo hueco.
 */
function endFitting(curve: Curve<Vector3>, t: 0 | 1, radius: number, kind: PipeEndKind | null | undefined): BufferGeometry[] {
  const point = curve.getPoint(t);
  const outward = curve.getTangent(t).multiplyScalar(t === 0 ? -1 : 1);
  const cap = endCap(curve, t, radius);
  if (kind === 'port') return [cap, ...flangeGeometry(point, outward, radius)];
  if (kind === 'free') return [cap, ...flangeGeometry(point, outward, radius, true)];
  if (kind === 'surface') return [cap, collarGeometry(point, outward, radius)];
  return [cap];
}

/** Disco que cierra el tubo en un extremo (t = 0 inicio, t = 1 fin), mirando hacia afuera. */
function endCap(curve: Curve<Vector3>, t: 0 | 1, radius: number): BufferGeometry {
  const cap = new CircleGeometry(radius, RADIAL_SEGMENTS);
  const point = curve.getPoint(t);
  const outward = curve.getTangent(t).multiplyScalar(t === 0 ? -1 : 1);
  // CircleGeometry mira hacia +z: se orienta su normal hacia afuera del tubo y se lleva al extremo
  cap.lookAt(outward);
  cap.translate(point.x, point.y, point.z);
  return cap;
}
