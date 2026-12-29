/** Punto en píxeles del SVG del diagrama (x a la derecha, y hacia abajo). */
export interface DiagramPoint {
  x: number;
  y: number;
}

export interface DiagramRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Tipo de imagen del diagrama. Solo `equipment` tiene modelo 3D; las demás son cuadros de datos, textos o
 * segmentos que en 3D se muestran como etiquetas.
 */
export type DiagramImageKind = 'equipment' | 'measurement' | 'calculation' | 'text' | 'segment' | 'imported';

/**
 * Ubicación vertical del equipo en la vista 3D (se configura en el diagramador, "Posición 3D"):
 * en el suelo; sobre otro equipo (toma la posición en el piso de su base y queda sobre su parte superior, más
 * `elevation`); o sobre una plataforma (skid o torre) cuyo apoyo queda a `elevation` metros, en su propia posición. El
 * valor del atributo sigue siendo "elevated" para no cambiar los diagramas ya guardados.
 */
export type DiagramPosition3dMode = 'ground' | 'on-top' | 'elevated';

export interface DiagramPosition3d {
  mode: DiagramPosition3dMode;
  /** id del equipo base ('on-top') o del equipo en el nivel inferior del skid ('elevated', opcional). */
  baseId: string | null;
  /** Metros: elevación extra sobre la base en 'on-top'; altura sobre el suelo en 'elevated'. */
  elevation: number;
}

export const GROUND_POSITION_3D: DiagramPosition3d = { mode: 'ground', baseId: null, elevation: 0 };

/** Giros en ángulo recto, como los íconos del 2D. */
export type DiagramRotation3d = 0 | 90 | 180 | 270;

export interface DiagramImage2D {
  id: string;
  /** Nombre exacto del archivo de la imagen, sin `.svg` y decodificado (p. ej. `valvula circular`); el .glb se llama igual. */
  name: string;
  kind: DiagramImageKind;
  rect: DiagramRect;
  center: DiagramPoint;
  activeId: string | null;
  /** Nombre del activo que se muestra (hideText o value). */
  label: string;
  value: string;
  position3d: DiagramPosition3d;
  /** Giro manual en la vista 3D ("Giro 3D" del diagramador), en grados en sentido horario visto desde arriba; sin valor = automático. */
  rotation3d?: DiagramRotation3d;
  /** Variable medida de un cuadro de medición (nombreMedicion y unidadVariable del SVG), si la tiene. */
  measurement?: { name: string; unit: string };
}

export type DiagramSegment2D =
  | { type: 'line'; from: DiagramPoint; to: DiagramPoint }
  | { type: 'quad'; from: DiagramPoint; control: DiagramPoint; to: DiagramPoint };

export interface DiagramArrow2D {
  id: string;
  /** Tramos en orden, tal como los dibuja maxGraph (rectas y curvas cuadráticas), terminando en la punta real. */
  segments: DiagramSegment2D[];
  start: DiagramPoint;
  /** Punta real de la flecha (o el final de la línea si no tiene cabeza). */
  end: DiagramPoint;
  hasHead: boolean;
  color: string;
  strokeWidth: number;
  /** Activo asociado a la línea (data-activeid), para colorear los riesgos. */
  activeId: string | null;
}

export interface DiagramScene2D {
  /** viewBox del SVG guardado (incluye el margen que agrega el guardado). */
  viewBox: DiagramRect | null;
  /** Rectángulo que ocupan las imágenes y flechas; null si el diagrama está vacío. */
  contentBounds: DiagramRect | null;
  images: DiagramImage2D[];
  arrows: DiagramArrow2D[];
  /** Lo que no se pudo interpretar; la vista sigue funcionando sin esos elementos. */
  warnings: string[];
}
