import { Group } from 'three';
import { PipeNetwork, PipeRun, PipeRunEnd } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { AdaptedNode } from './dwg-scene-adapter';
import type { Size3 } from './engine/diagram-3d-layout';
import { cloneModel, ModelTemplate } from './engine/diagram-3d-models';

/**
 * Diámetro de tubería (m) para el que está hecho node.glb (núcleo de 0.135 m de radio, puertos a 0.19 m): con tubos
 * más gruesos el modelo se agranda en proporción para que su núcleo siga cubriendo la unión.
 */
export const NODE_REFERENCE_DIAMETER = 0.2;
/** A su tamaño de referencia el núcleo apenas sobresale del tubo: se agranda para que el nodo se distinga. */
export const NODE_SIZE_FACTOR = 1.6;

/** Dónde va el modelo de un nodo: su núcleo (el origen del modelo) sobre el eje de la tubería. */
export interface NodePlacement {
  id: string;
  name: string;
  position: Size3;
  /** Giro sobre el eje vertical (radianes, como rotation.y de three). */
  rotationY: number;
  scale: number;
  /** Medidas ya escaladas, para su etiqueta y el encuadre (como las de un equipo). */
  size: Size3;
}

/** Dirección en planta (unitaria, x y z del 3D). */
interface PlanVector {
  x: number;
  z: number;
}

/**
 * Ubica cada nodo: en su punto sobre la tubería, a la altura del eje; del tamaño de la tubería más gruesa que llega y
 * girado para que el eje de sus puertos (`modelAxis`, el de la boquilla de salida del modelo) siga la línea principal:
 * la que pasa de largo (dos tramos opuestos) o, si no hay, la primera que llega.
 */
export function placeNodes(
  nodes: AdaptedNode[],
  network: Pick<PipeNetwork, 'runs' | 'nodes'>,
  options: { pxToMeters: number; height: number; diameterOf: (strokeWidth: number) => number; modelAxis: PlanVector; modelSize: Size3 },
): NodePlacement[] {
  const runById = new Map(network.runs.map((run) => [run.id, run]));
  const linksById = new Map(network.nodes.map((links) => [links.id, links]));
  return nodes.map((node) => {
    const runs = (linksById.get(node.id)?.runIds ?? []).map((id) => runById.get(id)!).filter(Boolean);
    const diameter = Math.max(NODE_REFERENCE_DIAMETER, ...runs.map((run) => options.diameterOf(run.strokeWidth)));
    const scale = (NODE_SIZE_FACTOR * diameter) / NODE_REFERENCE_DIAMETER;
    const directions = runs.flatMap((run) => leavingDirections(run, node.id));
    const main = mainDirection(directions);
    const rotationY = main ? angleOf(main) - angleOf(options.modelAxis) : 0;
    return {
      id: node.id,
      name: node.name,
      position: { x: node.point.x * options.pxToMeters, y: options.height, z: node.point.y * options.pxToMeters },
      rotationY,
      scale,
      size: { x: options.modelSize.x * scale, y: options.modelSize.y * scale, z: options.modelSize.z * scale },
    };
  });
}

/** Ángulo de una dirección en planta como rotation.y de three (lleva el eje x a esa dirección). */
function angleOf(v: PlanVector): number {
  return Math.atan2(-v.z, v.x);
}

/** La línea que pasa de largo (el par de direcciones más opuesto) o, si ninguna lo es, la primera. */
function mainDirection(directions: PlanVector[]): PlanVector | null {
  let best: { pair: PlanVector; cos: number } | null = null;
  for (let i = 0; i < directions.length; i++) {
    for (let j = i + 1; j < directions.length; j++) {
      const cos = directions[i].x * directions[j].x + directions[i].z * directions[j].z;
      if (cos < -0.9 && (!best || cos < best.cos)) best = { pair: directions[i], cos };
    }
  }
  return best?.pair ?? directions[0] ?? null;
}

/** Direcciones (planta) con que la tubería sale del nodo por cada extremo que termina en él. */
function leavingDirections(run: PipeRun, nodeId: string): PlanVector[] {
  const at = (end: PipeRunEnd) => end.kind === 'node' && end.nodeId === nodeId;
  const first = run.segments[0];
  const last = run.segments[run.segments.length - 1];
  const result: PlanVector[] = [];
  if (at(run.start) && first) result.push(...unit(first.from, first.type === 'quad' ? first.control : first.to));
  if (at(run.end) && last) result.push(...unit(last.to, last.type === 'quad' ? last.control : last.from));
  return result;
}

function unit(from: DiagramPoint, to: DiagramPoint): PlanVector[] {
  const x = to.x - from.x;
  const z = to.y - from.y;
  const length = Math.hypot(x, z);
  return length > 1e-6 ? [{ x: x / length, z: z / length }] : [];
}

/**
 * Modelos de los nodos, dentro de la capa de equipos para seleccionarlos y teñirlos igual que un equipo (mismo
 * `equipmentId` y nombre "equipment:<id>"). El origen de node.glb es su núcleo, que va sobre el eje de la tubería.
 */
export function addNodeModels(equipment: Group, placements: NodePlacement[], template: ModelTemplate): void {
  for (const placement of placements) {
    const model = cloneModel(template);
    model.position.set(placement.position.x, placement.position.y, placement.position.z);
    model.rotation.y = placement.rotationY;
    model.scale.setScalar(placement.scale);
    model.name = `equipment:${placement.id}`;
    model.userData = { equipmentId: placement.id, label: placement.name, processNode: true };
    equipment.add(model);
  }
}

/** Tubería de un nodo para su ficha: qué líneas del DWG la forman y qué hay en su otro extremo. */
export interface NodePipe {
  runId: string;
  entityIds: string[];
  name: string;
  /** Qué hay en el otro extremo (otro nodo, un equipo, una unión o nada). */
  other: string;
}

/** Lo que hay aguas arriba o aguas abajo de un nodo (para su ficha y para resaltarlo en 3D). */
export interface TraceSide {
  /** Tuberías teóricas, de la más cercana a la más lejana (`runId` = id de la tubería teórica). */
  pipes: { runId: string; name: string; entityIds: string[] }[];
  /** Pozos (origen del fluido). */
  wells: string[];
  /** Nodos del P&ID, del más cercano al más lejano. */
  nodes: string[];
  /** Otros equipos (válvulas, tanques…). */
  equipment: string[];
  /** Dónde termina el recorrido: aguas arriba, los orígenes; aguas abajo, las salidas. */
  ends: string[];
  /** Tuberías sin sentido conocido en el borde de lo recorrido. */
  unknownBorder: number;
  /** ids para resaltar en 3D: tuberías teóricas y equipos (también los nodos). */
  highlight: { pipes: string[]; equipment: string[] };
  /** Aguas arriba: cada línea de flujo (la tubería que sale de un pozo), su pozo y el tramo donde desemboca. */
  flowlines?: FlowlineTableRow[];
}

/** Fila de la tabla de líneas de flujo de un nodo. */
export interface FlowlineTableRow {
  segment: string;
  flowline: string;
  well: string;
  /** Tubería teórica de la línea de flujo (para verla en 3D) y sus entidades del DWG. */
  runId: string;
  entityIds: string[];
}

export interface NodeDetails {
  id: string;
  name: string;
  pipes: NodePipe[];
  upstream?: TraceSide;
  downstream?: TraceSide;
}

/** Lo que hace falta para describir los extremos y las líneas de una tubería. */
export interface RunDescriber {
  entityIdsOf(runId: string): string[];
  entityName(entityId: string): string;
  /** Segmento de la tubería según los rótulos del plano (p. ej. "12-3.04-05"); null si no tiene. */
  segmentOf?(runId: string): string | null;
  /** Diámetro de la tubería según los rótulos del plano (p. ej. '4"'); null si no tiene. */
  sizeOf?(runId: string): string | null;
  nodeName(nodeId: string): string;
  equipmentName(equipmentId: string): string;
}

/** Ficha de un nodo: sus tuberías, cada una con su otro extremo. */
export function nodeDetails(nodeId: string, name: string, network: Pick<PipeNetwork, 'runs' | 'nodes'>, describe: RunDescriber): NodeDetails {
  const runIds = network.nodes.find((n) => n.id === nodeId)?.runIds ?? [];
  const runs = runIds.map((id) => network.runs.find((run) => run.id === id)).filter((run): run is PipeRun => !!run);
  return {
    id: nodeId,
    name,
    pipes: runs.map((run) => {
      const startsHere = run.start.kind === 'node' && run.start.nodeId === nodeId;
      return {
        runId: run.id,
        entityIds: describe.entityIdsOf(run.id),
        name: runName(run.id, describe),
        other: describeRunEnd(startsHere ? run.end : run.start, run.id, network.runs, describe),
      };
    }),
  };
}

/** Los dos extremos de una tubería, descritos (para su ficha). */
export function describeRunEnds(run: PipeRun, network: Pick<PipeNetwork, 'runs'>, describe: RunDescriber): [string, string] {
  return [describeRunEnd(run.start, run.id, network.runs, describe), describeRunEnd(run.end, run.id, network.runs, describe)];
}

/** Nombre de una tubería: su segmento en el plano o, sin rótulo, las líneas del DWG que la forman. */
export function runName(runId: string, describe: RunDescriber): string {
  return describe.segmentOf?.(runId) ?? (describe.entityIdsOf(runId).map((id) => describe.entityName(id)).join(' + ') || 'Tubería');
}

/** Lo que hay en un extremo de la tubería `selfId`: otro nodo, un equipo, las tuberías de la unión o nada. */
export function describeRunEnd(end: PipeRunEnd, selfId: string, runs: readonly PipeRun[], describe: RunDescriber): string {
  switch (end.kind) {
    case 'node':
      return `Nodo ${describe.nodeName(end.nodeId)}`;
    case 'equipment':
      return describe.equipmentName(end.connection.equipmentId);
    case 'junction': {
      const others = junctionPipeNames(end.junctionId, selfId, runs, describe);
      return others.length > 0 ? `Unión con ${joinNames(others)}` : 'Unión';
    }
    default:
      return 'Extremo libre';
  }
}

/**
 * Nombres de las otras tuberías que llegan a la unión (con su diámetro si se conoce), en el orden de la red. Los tramos
 * con el mismo nombre se cuentan una vez: "LF-LY-201-3\" (2 tramos)".
 */
export function junctionPipeNames(junctionId: string, selfId: string, runs: readonly PipeRun[], describe: RunDescriber): string[] {
  const at = (end: PipeRunEnd) => end.kind === 'junction' && end.junctionId === junctionId;
  const counts = new Map<string, number>();
  for (const run of runs) {
    if (run.id === selfId || !(at(run.start) || at(run.end))) continue;
    const size = describe.sizeOf?.(run.id);
    const name = size ? `${runName(run.id, describe)} · ${size}` : runName(run.id, describe);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => (count > 1 ? `${name} (${count} tramos)` : name));
}

/** "A", "A y B", "A, B y C". */
function joinNames(names: string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}
