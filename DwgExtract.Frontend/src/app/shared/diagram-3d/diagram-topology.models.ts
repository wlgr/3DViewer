import { DiagramPoint } from './diagram-svg.models';

export type ArrowEnd = 'start' | 'end';

/** Inicio de flecha = salida del equipo; punta = entrada. Sin cabeza no se sabe el sentido. */
export type ConnectionRole = 'outlet' | 'inlet' | 'unknown';

/** Lado del ícono por donde llega la tubería (en 3D: left −x, right +x, top −z, bottom +z). */
export type ConnectionSide = 'left' | 'right' | 'top' | 'bottom';

/**
 * attached: el extremo está dentro del ícono o pegado a su borde.
 * inferred: queda a unos píxeles, pero la flecha apunta hacia el ícono.
 */
export type ConnectionConfidence = 'attached' | 'inferred';

export interface EquipmentConnection {
  equipmentId: string;
  arrowId: string;
  end: ArrowEnd;
  role: ConnectionRole;
  side: ConnectionSide;
  /** Posición a lo largo del lado, de 0 a 1 (de izquierda a derecha o de arriba a abajo), como exitX/exitY de maxGraph. */
  offset: number;
  /** Extremo de la flecha, en píxeles. */
  point: DiagramPoint;
  /** Dirección unitaria del equipo hacia la tubería. */
  outward: DiagramPoint;
  confidence: ConnectionConfidence;
}

export interface FreeEnd {
  arrowId: string;
  end: ArrowEnd;
  point: DiagramPoint;
}

export interface DiagramTopology {
  connections: EquipmentConnection[];
  /** Conexiones de cada equipo, por id de imagen. */
  byEquipment: Map<string, EquipmentConnection[]>;
  /** Extremos de tuberías que no llegan a ningún equipo (sueltos o sobre otra tubería). */
  freeEnds: FreeEnd[];
  /** Flechas que son tuberías. */
  pipeArrowIds: Set<string>;
  /** Flechas que solo unen textos o cuadros de datos: no se dibujan como tubo. */
  annotationArrowIds: Set<string>;
}
