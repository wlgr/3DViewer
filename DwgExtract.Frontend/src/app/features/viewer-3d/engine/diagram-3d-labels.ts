import { BufferGeometry, Group, Line, LineBasicMaterial, Vector3 } from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { DiagramPoint } from '../../../shared/diagram-3d/diagram-svg.models';
import { DiagramLabelModel, ValueCard, ValuePanel } from './diagram-3d-label-model';
import { EquipmentPlacement, PAD_HEIGHT } from './diagram-3d-layout';

/** Altura (m) de las tarjetas de valores, con un poste hasta el suelo. */
const CARD_HEIGHT = 2;
const TEXT_HEIGHT = 0.6;
const SEGMENT_HEIGHT = 1;
/** Separación entre la parte superior del equipo y su nombre (m). */
const NAME_OFFSET = 0.35;
/** Las tarjetas y los textos se atenúan al alejarse la cámara (m), para no saturar la vista general. */
export const DETAIL_FADE = { start: 40, end: 55 } as const;

export interface LabelsOptions {
  pxToMeters: number;
  /** Dónde va el nombre de cada equipo (o nodo): encima de su caja. */
  placements: Pick<EquipmentPlacement, 'id' | 'position' | 'size'>[];
  showNames: boolean;
  showValues: boolean;
  onCardClick: (card: ValueCard) => void;
  onSegmentClick: (name: string) => void;
}

/**
 * Etiquetas HTML de la vista 3D (CSS2D): nombres sobre los equipos, tarjetas de valores con su poste, textos sueltos
 * y segmentos. Las tarjetas y los segmentos se pueden tocar; los nombres y textos dejan pasar el puntero a la escena.
 */
export function buildLabelsGroup(model: DiagramLabelModel, options: LabelsOptions): Group {
  const group = new Group();
  group.name = 'labels';
  const toWorld = (p: DiagramPoint, height: number) => new Vector3(p.x * options.pxToMeters, height, p.y * options.pxToMeters);
  const placements = new Map(options.placements.map((placement) => [placement.id, placement]));

  if (options.showNames) {
    model.names.forEach((name) => {
      const placement = placements.get(name.equipmentId);
      if (!placement) return;
      const label = labelObject(nameElement(name.text), new Vector3(placement.position.x, placement.position.y + placement.size.y + NAME_OFFSET, placement.position.z));
      label.userData = { equipmentId: name.equipmentId, kind: 'name' };
      group.add(label);
    });
  }

  if (options.showValues) {
    model.panels.forEach((panel) => {
      const top = toWorld(panel.point, CARD_HEIGHT);
      const label = labelObject(panelElement(panel, options.onCardClick), top, DETAIL_FADE);
      // El panel queda encima de su punto, apoyado en el poste
      label.center.set(0.5, 1);
      group.add(label);
      const pole = new Line(new BufferGeometry().setFromPoints([toWorld(panel.point, PAD_HEIGHT), top]), new LineBasicMaterial({ color: 0x4b5563, transparent: true, opacity: 0.7 }));
      pole.userData = { fade: DETAIL_FADE };
      group.add(pole);
    });
    model.texts.forEach((text) => group.add(labelObject(textElement(text.text), toWorld(text.point, TEXT_HEIGHT), DETAIL_FADE)));
    model.segments.forEach((segment) =>
      group.add(labelObject(segmentElement(segment.name, () => options.onSegmentClick(segment.name)), toWorld(segment.point, SEGMENT_HEIGHT))),
    );
  }

  return group;
}

function labelObject(element: HTMLElement, position: Vector3, fade?: { start: number; end: number }): CSS2DObject {
  const object = new CSS2DObject(element);
  object.position.copy(position);
  if (fade) object.userData = { fade };
  return object;
}

function nameElement(text: string): HTMLElement {
  return styled('div', text, {
    padding: '1px 8px',
    borderRadius: '999px',
    background: 'rgba(255, 255, 255, 0.85)',
    color: '#1f2937',
    font: '600 11px/1.4 system-ui, sans-serif',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.2)',
  });
}

function textElement(text: string): HTMLElement {
  return styled('div', text, {
    color: '#111827',
    font: '600 11px/1.3 system-ui, sans-serif',
    textAlign: 'center',
    whiteSpace: 'pre-line',
    maxWidth: '160px',
    pointerEvents: 'none',
    textShadow: '0 0 3px #ffffff, 0 0 3px #ffffff',
  });
}

/** Panel de valores: una fila por cuadro (título a la izquierda, valor y unidad a la derecha), cada una con su color y su clic. */
function panelElement(panel: ValuePanel, onRowClick: (card: ValueCard) => void): HTMLElement {
  const element = styled('div', '', {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    padding: '3px',
    borderRadius: '6px',
    background: 'rgba(255, 255, 255, 0.6)',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.25)',
    pointerEvents: 'auto',
  });
  panel.rows.forEach((card) => element.append(rowElement(card, () => onRowClick(card))));
  return element;
}

function rowElement(card: ValueCard, onClick: () => void): HTMLElement {
  const background = card.color ?? 'rgba(255, 255, 255, 0.95)';
  const color = card.color && isDark(card.color) ? '#ffffff' : '#111827';
  const row = styled('div', '', {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: '10px',
    minWidth: '120px',
    maxWidth: '220px',
    padding: '1px 7px',
    borderRadius: '4px',
    background,
    color,
    border: card.unmatched ? '1px dashed #6b7280' : '1px solid rgba(0, 0, 0, 0.12)',
    font: '11px/1.35 system-ui, sans-serif',
    cursor: 'pointer',
  });
  row.title = [card.subtitle, card.tooltip].filter(Boolean).join('\n');
  row.append(styled('span', card.title || card.subtitle, { fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }));
  const value = styled('span', card.value, { fontWeight: '700', whiteSpace: 'nowrap' });
  if (card.unit) value.append(styled('span', ` ${card.unit}`, { fontSize: '10px', fontWeight: '400' }));
  row.append(value);
  row.addEventListener('click', onClick);
  return row;
}

function segmentElement(name: string, onClick: () => void): HTMLElement {
  const element = styled('div', `Corriente: ${name}`, {
    padding: '2px 10px',
    borderRadius: '999px',
    background: '#ea580c',
    color: '#ffffff',
    font: '600 11px/1.4 system-ui, sans-serif',
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    pointerEvents: 'auto',
  });
  element.addEventListener('click', onClick);
  return element;
}

function styled(tag: string, text: string, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = text;
  Object.assign(element.style, style);
  return element;
}

/** Texto blanco sobre colores oscuros (luminancia percibida < 0.5), como el valor del 2D. */
function isDark(hex: string): boolean {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
}
