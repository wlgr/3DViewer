/** Espejo del contrato del backend (DwgExtract.Business/Models). Coordenadas en unidades del dibujo, puntos [x, y]. */

export type Point2 = [number, number];

export interface DrawingScene {
  schemaVersion: number;
  source: SourceInfo;
  layers: LayerInfo[];
  /** Tipos de línea no continuos de las líneas sueltas (ausente en escenas anteriores). */
  linetypes?: LinetypeInfo[];
  /** Puntas de flecha sueltas que marcan el sentido del flujo (ausente en escenas anteriores). */
  flowArrows?: FlowArrowDto[];
  pipes: PipeDto[];
  components: ComponentDto[];
  groups: ComponentGroupDto[];
  lines: LineDto[];
  texts: TextDto[];
  /** Ficha de propiedades por id de tubería, línea abierta o componente. */
  properties: Record<string, PropertySheet>;
}

/** Ficha de propiedades de una entidad del DWG (dialog de la vista 3D). */
export interface PropertySheet {
  name: string;
  subtitle: string | null;
  kind: 'pipe' | 'line' | 'component';
  sections: PropertySection[];
}

export interface PropertySection {
  title: string;
  items: PropertyItem[];
  /** Propiedades definidas pero sin valor. */
  empty: string[];
}

export interface PropertyItem {
  label: string;
  value: string;
}

export interface SourceInfo {
  fileName: string;
  sha256: string;
  version: string;
  units: string;
  producer: string;
  proxyGraphics: boolean;
  extents: { min: Point2; max: Point2 };
  gapTolerance: number;
  entityCounts: Record<string, number>;
  unknownClasses: Record<string, number>;
  unhandled: Record<string, number>;
  notificationCount: number;
  warnings: string[];
}

/** pipe: tubería 3D · signal: línea de instrumento (tubo fino, sin boquillas de proceso) · line: trazo plano · hidden. */
export type LayerRole = 'pipe' | 'signal' | 'line' | 'hidden';

export interface LayerInfo {
  name: string;
  color: string;
  visible: boolean;
  suggestedRole: LayerRole;
  /** Líneas sueltas (LINE, POLYLINE…). */
  lineCount: number;
  /** Líneas de proceso inteligentes (SLINE de Plant 3D). */
  pipeCount?: number;
}

export type PipeEndKind = 'asset' | 'tee' | 'insert' | 'open';

export interface PipeEnd {
  point: Point2;
  kind: PipeEndKind;
  connectsTo: string | null;
}

export interface PipeDto {
  id: string;
  layer: string;
  color: string;
  source: string;
  vertices: Point2[];
  start: PipeEnd;
  end: PipeEnd;
  quality: 'simple' | 'branched';
  /** Los vértices van en el sentido del flujo: el inicio sale de un equipo y el fin entra a otro. */
  directed?: boolean;
}

export type MatchStatus = 'exact' | 'doubtful' | 'unmatched' | 'named';

export interface OutlineDto {
  /** [x1, y1, x2, y2] */
  segments: [number, number, number, number][];
  /** [cx, cy, r] */
  circles: [number, number, number][];
  filled: boolean;
}

export interface ComponentDto {
  id: string;
  source: string;
  layer: string;
  color: string;
  groupKey: string;
  symbol: string | null;
  /** Nombre legible del símbolo si el del bloque no lo es (p. ej. "POZO (bloque pegado)" para un A$C…). */
  symbolLabel?: string | null;
  match: { status: MatchStatus; distance: number } | null;
  position: Point2;
  /** Radianes, antihorario. */
  rotation: number;
  size: number;
  /** [minX, minY, maxX, maxY] */
  bbox: [number, number, number, number];
  tag: string | null;
  nominalSize: string | null;
  attributes: Record<string, string>;
  outline: OutlineDto;
  /** Boquilla dibujada sobre un equipo: id de ese equipo. */
  nozzleOf?: string | null;
  /** Dirección hacia afuera de la boquilla [dx, dy] (unitaria, ejes del dibujo con Y hacia arriba). */
  nozzleDirection?: Point2 | null;
  /** Sentido del flujo que marca el símbolo (p. ej. la flecha de una válvula check) [dx, dy], Y hacia arriba. */
  flowDirection?: Point2 | null;
}

export interface ComponentGroupDto {
  key: string;
  label: string;
  kind: 'block' | 'symbol' | 'shape' | 'proxy';
  matchStatus: MatchStatus;
  count: number;
  layers: string[];
  sources: string[];
  medianSize: number;
  /** Silueta del representante, centrada en (0, 0). */
  outline: OutlineDto;
  componentIds: string[];
}

export interface LineDto {
  id: string;
  layer: string;
  color: string;
  points: Point2[];
  closed: boolean;
  /** Parte del dibujo de un símbolo (contorno de líneas sueltas o trazo dentro de él): no es tubería aunque su capa lo sea. */
  symbolOutline?: boolean;
  /** Tipo de línea efectivo (POR CAPA resuelto); ausente o null si es continua. */
  linetype?: string | null;
}

/** Punta de flecha suelta (triángulo relleno): su punta, hacia dónde apunta ([dx, dy] unitario, Y hacia arriba) y su largo. */
export interface FlowArrowDto {
  id: string;
  layer: string;
  tip: Point2;
  direction: Point2;
  length: number;
}

/** Tipo de línea usado por las líneas sueltas del dibujo. */
export interface LinetypeInfo {
  name: string;
  description?: string | null;
  /** Su patrón tiene huecos: se dibuja punteada. */
  dashed: boolean;
  lineCount: number;
  /** pipe (según su capa) o line (trazo plano): las punteadas empiezan como line. */
  suggestedRole: LinetypeRole;
}

/** Qué hacer con las líneas de un tipo: seguir el rol de su capa (pueden ser tubería) o dibujarlas planas. */
export type LinetypeRole = 'pipe' | 'line';

export interface TextDto {
  id: string;
  layer: string;
  text: string;
  position: Point2;
  height: number;
  rotation: number;
  /** Si es un atributo de bloque: el handle del bloque dueño (componente o bloque sin geometría, p. ej. un rótulo de línea). */
  ownerId?: string | null;
  /** Nombre del atributo (p. ej. "SEGMENT", "DIAMETER"). */
  attribute?: string | null;
}

export interface DrawingSummary {
  id: string;
  source: SourceInfo;
  counts: { pipes: number; components: number; groups: number; lines: number; texts: number };
}

/** Figuras especiales además de los ids del catálogo GLB. */
export const OUTLINE_FIGURE = '@outline';
export const OMIT_FIGURE = '@omit';
/**
 * Figura del catálogo que marca un nodo del P&ID: no es un equipo sino el punto donde cambian las corrientes. Las
 * tuberías terminan en él (cada tramo entre nodos es una tubería distinta) y su modelo va sobre el eje de la tubería.
 */
export const NODE_FIGURE = 'node';

export interface FigureAssignment {
  /** groupKey → figureId */
  groups: Record<string, string>;
  /** id del componente → figureId (prioridad sobre el grupo) */
  overrides: Record<string, string>;
  layerRoles: Record<string, LayerRole>;
  /** tipo de línea → rol; los que no estén usan el sugerido (las punteadas no son tubería). */
  linetypeRoles?: Record<string, LinetypeRole>;
  /** groupKeys de las válvulas cerradas (cortan el paso); null o ausente = las sugeridas por su nombre. */
  closedGroups?: string[] | null;
  /** Atributos que rotulan las líneas; null o ausente = los de por defecto (DEFAULT_LINE_LABEL_TAGS). */
  lineLabels?: LineLabelTags | null;
}

/** Nombres de atributo de bloque (sin distinguir mayúsculas ni acentos) que dan el nombre y el diámetro de una línea. */
export interface LineLabelTags {
  name: string[];
  size: string[];
}

/** Los que se reconocen si el usuario no eligió otros. Un SIZE solo no rotula una línea (las válvulas lo tienen). */
export const DEFAULT_LINE_LABEL_TAGS: LineLabelTags = {
  name: ['SEGMENT', 'SEGMENTO', 'LINE', 'LINEA', 'NO_LINE', 'LINE_NO', 'LINE_NUMBER', 'LINE_TAG'],
  size: ['DIAMETER', 'DIAMETRO', 'SIZE', 'NPS', 'DN'],
};

/** Archivo descargable con la asignación (GET /assignments/export); se vuelve a aplicar con /assignments/import. */
export interface AssignmentFile {
  kind: string;
  schemaVersion: number;
  drawing: { fileName: string; sha256: string } | null;
  groups: Record<string, string>;
  overrides: Record<string, string>;
  layerRoles: Record<string, LayerRole>;
}

/** Lo aplicable de un AssignmentFile a este dibujo (el backend no lo guarda). */
export interface AssignmentImportResult {
  assignment: FigureAssignment;
  sameDrawing: boolean;
  sourceFileName: string | null;
  discardedGroups: string[];
  discardedOverrides: string[];
  discardedLayerRoles: string[];
  /** Tipos de línea que no existen en este dibujo o con un rol inválido. */
  discardedLinetypeRoles?: string[];
  /** El archivo traía atributos de rótulo inválidos y se descartaron. */
  discardedLineLabels?: boolean;
}

/** Problema devuelto por el backend (ProblemDetails). */
export interface ApiProblem {
  title?: string;
  detail?: string;
  status?: number;
}
