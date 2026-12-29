import { IDiagramNodeValue } from '../../../core/models/diagram-node-value';
import { DiagramImage2D, DiagramPoint, DiagramRect, DiagramScene2D } from '../../../shared/diagram-3d/diagram-svg.models';

/** Separación máxima (px) entre un texto y el cuadro de medición al que titula (a su izquierda o encima). */
export const TITLE_GAP_PX = 40;
/** Tolerancia (px) para que un texto que se toca con el cuadro cuente como "a su izquierda" o "encima". */
const TOUCH_PX = 4;

export interface EquipmentNameLabel {
  equipmentId: string;
  text: string;
}

/** Tarjeta de un cuadro de medición: título, valor con su unidad y color del target (si lo cumple). */
export interface ValueCard {
  imageId: string;
  nodeId: string | null;
  title: string;
  /** Punto de información del cuadro (hideText), p. ej. "B2-WD 01 PI FQ". */
  subtitle: string;
  value: string;
  unit: string;
  /** Color de fondo: el del target cuando el valor lo cumple y los targets están visibles; null = neutra. */
  color: string | null;
  /** El valor tiene target pero no lo cumple (borde gris discontinuo, como la pastilla del 2D). */
  unmatched: boolean;
  tooltip: string;
  point: DiagramPoint;
}

/**
 * Cuadros de medición apilados en el 2D (una columna, como la tabla de valores de un pozo): en 3D van en un solo
 * panel con una fila por valor, porque tarjetas separadas a 1 m de profundidad se taparían entre sí.
 */
export interface ValuePanel {
  rows: ValueCard[];
  /** Arriba al centro de la columna. */
  point: DiagramPoint;
}

export interface TextLabel {
  text: string;
  point: DiagramPoint;
}

export interface SegmentLabel {
  name: string;
  point: DiagramPoint;
}

export interface DiagramLabelModel {
  names: EquipmentNameLabel[];
  cards: ValueCard[];
  /** Las tarjetas agrupadas por columna (una sola tarjeta también forma su panel). */
  panels: ValuePanel[];
  /** Textos que no titulan ninguna tarjeta (títulos del diagrama, "MACROFOSA", "SALTO A"...). */
  texts: TextLabel[];
  segments: SegmentLabel[];
}

/**
 * Arma las etiquetas de la vista 3D a partir del diagrama y sus valores: el nombre de cada equipo, una tarjeta por
 * cuadro de medición (titulada con el texto que el usuario puso a su lado o, si no hay, con la variable medida), los
 * textos sueltos y los segmentos.
 */
export function buildLabelModel(diagram: DiagramScene2D, nodes: IDiagramNodeValue[], targetsVisible: boolean): DiagramLabelModel {
  const texts = diagram.images.filter((image) => image.kind === 'text' && image.label.trim());
  const boxes = diagram.images.filter((image) => image.kind === 'measurement' || image.kind === 'calculation');
  const titles = assignTitles(boxes, texts);
  const usedTexts = new Set([...titles.values()].map((text) => text.id));
  const cards = boxes.map((box) => buildCard(box, findNode(nodes, box.id), titles.get(box.id) ?? null, targetsVisible));
  const cardById = new Map(cards.map((card) => [card.imageId, card]));

  return {
    names: diagram.images
      .filter((image) => image.kind === 'equipment' && image.label.trim())
      .map((image) => ({ equipmentId: image.id, text: image.label.trim() })),
    cards,
    panels: groupStackedBoxes(boxes).map((column) => ({
      rows: column.map((box) => cardById.get(box.id)!),
      point: { x: column.reduce((sum, box) => sum + box.center.x, 0) / column.length, y: Math.min(...column.map((box) => box.rect.y)) },
    })),
    texts: texts.filter((text) => !usedTexts.has(text.id)).map((text) => ({ text: text.label.trim(), point: text.center })),
    segments: diagram.images
      .filter((image) => image.kind === 'segment' && image.label.trim())
      .map((image) => ({ name: image.label.trim(), point: image.center })),
  };
}

function buildCard(box: DiagramImage2D, node: IDiagramNodeValue | null, title: DiagramImage2D | null, targetsVisible: boolean): ValueCard {
  const status = node?.targetStatus;
  const condition = node?.targetDetail?.condition || node?.target || 'Sin target';
  const tooltip = [`Fecha: ${node?.date || 'No dato'}`, `Target: ${condition}`, ...(node?.targetDetail?.classification ? [`Clasificación: ${node.targetDetail.classification}`] : [])].join('\n');
  return {
    imageId: box.id,
    nodeId: node?.id ?? null,
    title: (title?.label ?? box.measurement?.name ?? '').replace(/\s+/g, ' ').trim(),
    subtitle: box.label,
    value: node?.value || 'No dato',
    unit: box.measurement?.unit ?? '',
    color: targetsVisible && status === 'matched' && isHexColor(node?.color) ? node!.color : null,
    unmatched: targetsVisible && status === 'noMatch',
    tooltip,
    point: box.center,
  };
}

/** Separación vertical máxima (px) entre cuadros de una misma columna, y desalineación horizontal tolerada. */
const STACK_GAP_PX = 15;
const STACK_ALIGN_PX = 30;

/**
 * Agrupa los cuadros apilados en columna: se superponen horizontalmente (o sus centros están a STACK_ALIGN_PX o
 * menos) y entre uno y otro hay STACK_GAP_PX o menos en vertical. Cada columna queda ordenada de arriba a abajo.
 */
export function groupStackedBoxes(boxes: DiagramImage2D[]): DiagramImage2D[][] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].rect;
      const b = boxes[j].rect;
      const aligned = (a.x < b.x + b.width && a.x + a.width > b.x) || Math.abs(boxes[i].center.x - boxes[j].center.x) <= STACK_ALIGN_PX;
      const verticalGap = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height);
      if (aligned && verticalGap <= STACK_GAP_PX) parent[find(i)] = find(j);
    }
  }
  const columns = new Map<number, DiagramImage2D[]>();
  boxes.forEach((box, i) => columns.set(find(i), [...(columns.get(find(i)) ?? []), box]));
  return [...columns.values()].map((column) => column.sort((a, b) => a.rect.y - b.rect.y));
}

/**
 * Título de cada cuadro: el texto más cercano a su izquierda (alineado verticalmente) o encima (alineado
 * horizontalmente), a TITLE_GAP_PX o menos. Cada texto titula un solo cuadro: el más cercano.
 */
export function assignTitles(boxes: DiagramImage2D[], texts: DiagramImage2D[]): Map<string, DiagramImage2D> {
  const candidates = boxes.flatMap((box) =>
    texts.flatMap((text) => {
      const gap = titleGap(box.rect, text.rect);
      return gap === null ? [] : [{ box, text, gap }];
    }),
  );
  candidates.sort((a, b) => a.gap - b.gap);

  const titles = new Map<string, DiagramImage2D>();
  const usedTexts = new Set<string>();
  candidates.forEach(({ box, text }) => {
    if (titles.has(box.id) || usedTexts.has(text.id)) return;
    titles.set(box.id, text);
    usedTexts.add(text.id);
  });
  return titles;
}

/** Separación entre el texto y el cuadro si el texto está a su izquierda o encima; null si no. */
function titleGap(box: DiagramRect, text: DiagramRect): number | null {
  const overlapsVertically = text.y < box.y + box.height && text.y + text.height > box.y;
  const overlapsHorizontally = text.x < box.x + box.width && text.x + text.width > box.x;
  const leftGap = box.x - (text.x + text.width);
  const aboveGap = box.y - (text.y + text.height);
  const gaps: number[] = [];
  if (overlapsVertically && leftGap >= -TOUCH_PX && leftGap <= TITLE_GAP_PX) gaps.push(Math.max(0, leftGap));
  if (overlapsHorizontally && aboveGap >= -TOUCH_PX && aboveGap <= TITLE_GAP_PX) gaps.push(Math.max(0, aboveGap));
  return gaps.length ? Math.min(...gaps) : null;
}

function findNode(nodes: IDiagramNodeValue[], imageId: string): IDiagramNodeValue | null {
  return nodes.find((node) => node.id === imageId || (!!node.comments && node.comments === imageId)) ?? null;
}

function isHexColor(color: string | null | undefined): color is string {
  return !!color && /^#[0-9a-f]{6}$/i.test(color.trim());
}

/** Opacidad de una etiqueta según la distancia de la cámara: 1 cerca, 0 lejos, gradual entre las dos distancias. */
export function fadeByDistance(distance: number, fadeStart: number, fadeEnd: number): number {
  if (distance <= fadeStart) return 1;
  if (distance >= fadeEnd) return 0;
  return 1 - (distance - fadeStart) / (fadeEnd - fadeStart);
}
