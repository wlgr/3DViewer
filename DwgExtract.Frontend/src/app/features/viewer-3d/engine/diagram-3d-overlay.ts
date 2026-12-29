import {
  ArrowHelper,
  BufferGeometry,
  CircleGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  QuadraticBezierCurve3,
  RingGeometry,
  Vector3,
} from 'three';
import { DiagramImageKind, DiagramPoint, DiagramScene2D } from '../../../shared/diagram-3d/diagram-svg.models';
import { ConnectionRole, DiagramTopology } from '../../../shared/diagram-3d/diagram-topology.models';
import { PipeNetwork } from '../../../shared/diagram-3d/diagram-pipe-network';
import { Size3 } from './diagram-3d-layout';
import { PortRole } from './diagram-3d-orientation';

/** Altura sobre la grava para que el esquema no se mezcle con el suelo. */
const OVERLAY_HEIGHT = 0.03;
const CURVE_SAMPLES = 12;
const ARROW_TIP_RADIUS = 0.18;

const KIND_COLORS: Record<DiagramImageKind, number> = {
  equipment: 0x1d4ed8,
  measurement: 0x16a34a,
  calculation: 0x9333ea,
  text: 0x6b7280,
  segment: 0xea580c,
  imported: 0x0891b2,
};

const ROLE_COLORS: Record<ConnectionRole, number> = { inlet: 0x16a34a, outlet: 0xf97316, unknown: 0x6b7280 };
const JUNCTION_COLOR = 0x9333ea;
const MARKER_RADIUS = 0.3;
const FREE_END_RADIUS = 0.15;

/**
 * Esquema plano del diagrama sobre el suelo: un rectángulo por imagen (color según su tipo) y una línea por flecha,
 * con un punto en la punta. Con la topología, marca además cada conexión con un equipo (verde entrada, naranja salida,
 * gris sin sentido; con aro si es deducida), cada unión entre tuberías (violeta) y los extremos sueltos (gris).
 * Sirve para comparar la lectura del SVG con el 2D.
 */
export function buildDiagramOverlay(
  diagram: DiagramScene2D,
  pxToMeters: number,
  topology?: DiagramTopology,
  network?: PipeNetwork,
  portMarks?: OverlayPortMarks,
): Group {
  const group = new Group();
  group.name = 'diagram-overlay';
  const toWorld = (p: DiagramPoint, height = OVERLAY_HEIGHT) => new Vector3(p.x * pxToMeters, height, p.y * pxToMeters);
  if (portMarks) addPortMarks(group, portMarks, toWorld);

  diagram.images.forEach((image) => {
    const plane = new Mesh(
      new PlaneGeometry(image.rect.width * pxToMeters, image.rect.height * pxToMeters),
      new MeshBasicMaterial({ color: KIND_COLORS[image.kind], transparent: true, opacity: image.kind === 'equipment' ? 0.6 : 0.35, depthWrite: false }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.copy(toWorld(image.center));
    plane.name = `${image.kind}:${image.name}`;
    group.add(plane);
  });

  if (topology) addConnectionMarkers(group, topology, network, toWorld);

  diagram.arrows.forEach((arrow) => {
    const points = arrow.segments.flatMap((segment, index) => {
      const head = index === 0 ? [toWorld(segment.from, OVERLAY_HEIGHT * 2)] : [];
      if (segment.type === 'line') return [...head, toWorld(segment.to, OVERLAY_HEIGHT * 2)];
      const curve = new QuadraticBezierCurve3(
        toWorld(segment.from, OVERLAY_HEIGHT * 2),
        toWorld(segment.control, OVERLAY_HEIGHT * 2),
        toWorld(segment.to, OVERLAY_HEIGHT * 2),
      );
      return [...head, ...curve.getPoints(CURVE_SAMPLES).slice(1)];
    });
    // Las flechas blancas no se verían sobre la grava
    const color = /^(white|#fff(fff)?)$/i.test(arrow.color) ? '#000000' : arrow.color;
    const line = new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color }));
    line.name = `arrow:${arrow.id}`;
    group.add(line);

    if (arrow.hasHead) {
      const tip = new Mesh(new CircleGeometry(ARROW_TIP_RADIUS, 16), new MeshBasicMaterial({ color }));
      tip.rotation.x = -Math.PI / 2;
      tip.position.copy(toWorld(arrow.end, OVERLAY_HEIGHT * 2));
      group.add(tip);
    }
  });

  return group;
}

/** Boquillas colocadas (con su rol) y qué conexión del diagrama atiende cada una (Fase 9). */
export interface OverlayPortMarks {
  ports: { position: Size3; direction: Size3; role: PortRole }[];
  /** Línea de la conexión (px del diagrama) a su boquilla (m). */
  links: { from: DiagramPoint; to: Size3 }[];
  /** Conexiones sin boquilla (más conexiones que boquillas). */
  unassigned: DiagramPoint[];
}

const PORT_COLORS: Record<PortRole, number> = { in: 0x16a34a, out: 0xf97316, any: 0x6b7280 };
const PORT_ARROW_LENGTH = 0.6;
const UNASSIGNED_COLOR = 0xdc2626;

/** Flecha en cada boquilla, línea de cada conexión a su boquilla y aro rojo en las conexiones sin boquilla. */
function addPortMarks(group: Group, marks: OverlayPortMarks, toWorld: (p: DiagramPoint, height?: number) => Vector3): void {
  const overlayOnTop = (object: Object3D) => {
    object.renderOrder = 11;
    object.traverse((child) => {
      const material = (child as Mesh).material as Material | undefined;
      if (material) {
        material.depthTest = false;
        material.depthWrite = false;
      }
    });
    group.add(object);
  };

  marks.ports.forEach((port) => {
    const origin = new Vector3(port.position.x, port.position.y, port.position.z);
    const direction = new Vector3(port.direction.x, port.direction.y, port.direction.z).normalize();
    overlayOnTop(new ArrowHelper(direction, origin, PORT_ARROW_LENGTH, PORT_COLORS[port.role], PORT_ARROW_LENGTH * 0.35, PORT_ARROW_LENGTH * 0.25));
  });

  marks.links.forEach(({ from, to }) => {
    const points = [toWorld(from, 0.2), new Vector3(to.x, to.y, to.z)];
    overlayOnTop(new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: 0x111827 })));
  });

  marks.unassigned.forEach((point) => {
    const ring = new Mesh(new RingGeometry(MARKER_RADIUS * 1.6, MARKER_RADIUS * 2, 24), new MeshBasicMaterial({ color: UNASSIGNED_COLOR }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(toWorld(point, 0.2));
    overlayOnTop(ring);
  });
}

function addConnectionMarkers(
  group: Group,
  topology: DiagramTopology,
  network: PipeNetwork | undefined,
  toWorld: (p: DiagramPoint, height?: number) => Vector3,
): void {
  // Por encima de las losas y sin prueba de profundidad: son una ayuda para verificar y se ven aunque las tape un equipo
  const markerHeight = 0.2;
  const markerMaterial = (color: number) => new MeshBasicMaterial({ color, depthTest: false, depthWrite: false });
  const flat = (mesh: Mesh, point: DiagramPoint) => {
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(toWorld(point, markerHeight));
    mesh.renderOrder = 10;
    group.add(mesh);
  };

  const disc = (point: DiagramPoint, color: number, inferred: boolean) => {
    flat(new Mesh(new CircleGeometry(MARKER_RADIUS, 20), markerMaterial(color)), point);
    if (inferred) flat(new Mesh(new RingGeometry(MARKER_RADIUS * 1.25, MARKER_RADIUS * 1.55, 24), markerMaterial(color)), point);
  };

  topology.connections.forEach((connection) => disc(connection.point, ROLE_COLORS[connection.role], connection.confidence === 'inferred'));
  network?.junctions.forEach((junction) => disc(junction.point, JUNCTION_COLOR, junction.confidence === 'inferred'));

  // Con la red, los extremos libres son solo los que no llegan a otra tubería
  const freePoints = network ? network.freeEnds : topology.freeEnds.map((freeEnd) => freeEnd.point);
  freePoints.forEach((point) => flat(new Mesh(new CircleGeometry(FREE_END_RADIUS, 12), markerMaterial(0x9ca3af)), point));
}
