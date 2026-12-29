import { DiagramImage2D } from '../../shared/diagram-3d/diagram-svg.models';
import { DiagramTopology } from '../../shared/diagram-3d/diagram-topology.models';
import type { Size3 } from './engine/diagram-3d-layout';
import { chooseOrientation, clockwiseToRotation, EquipmentOrientation, ModelPort } from './engine/diagram-3d-orientation';

export interface OrientationOptions {
  /** Líneas de señal o instrumento: no ocupan boquillas del modelo. */
  isSignal?: (arrowId: string) => boolean;
  /**
   * Una entrada nunca ocupa una boquilla de salida ni al revés: las que no tengan boquilla de su rol quedan sin asignar y
   * el visor les genera una (dwg-nozzles).
   */
  strictRoles?: boolean;
}

/**
 * Giro de cada equipo y qué boquilla atiende cada tubería, como en SigcoNims:
 * - si el modelo tiene boquillas y le llegan tuberías, el motor elige el giro (0/90/180/270) que apunta las boquillas
 *   hacia ellas y asigna una boquilla a cada una (el ruteo lleva el tubo hasta esa boquilla, con brida);
 * - si no tiene boquillas, o no le llega ninguna tubería, conserva el giro del símbolo del DWG y las tuberías llegan a
 *   la superficie del modelo.
 *
 * Las boquillas se leen del propio .glb al cargarlo (`readModelPorts`): no hay ninguna lista de modelos con boquillas.
 * Para agregarlas a un modelo, en Blender se crean Empties llamados `<modelo>_port_in_N`, `<modelo>_port_out_N` o
 * `<modelo>_port_any_N` en la cara de conexión, con su eje Z local apuntando hacia afuera; basta con reemplazar el
 * .glb en `assets/diagram-builder-3d` y recargar la vista.
 */
export function computeOrientations(
  images: DiagramImage2D[],
  templates: ReadonlyMap<string, { ports: ModelPort[]; size: Size3 }>,
  topology: Pick<DiagramTopology, 'byEquipment'>,
  options: OrientationOptions = {},
): Map<string, EquipmentOrientation> {
  const orientations = new Map<string, EquipmentOrientation>();
  const isSignal = options.isSignal ?? (() => false);
  for (const image of images) {
    if (image.kind !== 'equipment') continue;
    const template = templates.get(image.name);
    const connections = topology.byEquipment.get(image.id) ?? [];
    const process = connections.filter((c) => !isSignal(c.arrowId));
    const symbolRotation = image.rotation3d === undefined ? undefined : clockwiseToRotation(image.rotation3d);
    // Primero las boquillas del modelo, por rol; las tuberías que sobren tendrán una boquilla generada
    if (template && template.ports.length > 0 && process.length > 0) {
      const chosen = chooseOrientation(template.ports, process, template.size, undefined, options.strictRoles);
      const signals = connections.filter((c) => isSignal(c.arrowId)).map((connection) => ({ connection, port: null, roleMismatch: false }));
      orientations.set(image.id, { ...chosen, assignments: [...chosen.assignments, ...signals] });
    } else {
      orientations.set(image.id, {
        rotation: symbolRotation ?? 0,
        assignments: connections.map((connection) => ({ connection, port: null, roleMismatch: false })),
        rolesIgnored: false,
      });
    }
  }
  return orientations;
}
