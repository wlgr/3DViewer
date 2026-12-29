import { PlatformKind, platformByName, PLATFORMS } from '../../../shared/diagram-3d/diagram-platform';
import type { Size3 } from './diagram-3d-layout';

/** Plataforma de un equipo "Sobre plataforma", ya escalada para él. */
export interface PlatformPlacement {
  kind: PlatformKind;
  /** Escala uniforme del modelo: no se deforma. */
  scale: number;
  /** Giro del modelo (grados, como rotation.y): el largo del skid va a lo largo del equipo. */
  rotation: 0 | 90;
  /** Altura (m) donde apoya el equipo. */
  seatHeight: number;
  /** Altura (m) del nivel inferior del skid (escalada); null en la torre. */
  lowerSeatHeight: number | null;
  /** Equipo en el nivel inferior del skid; null si no hay. */
  belowId: string | null;
  /** Alto total del modelo escalado (m). */
  height: number;
  /** Media planta que ocupa el modelo (m), ya escalada y girada. */
  half: { x: number; z: number };
  /** Se agrandó por encima de la altura pedida para que el equipo (o el de abajo) quepa en ella. */
  grown: boolean;
}

/** Sin pista en el nombre, un equipo más alto que ancho o con un lado mayor que esto (m) va en la torre. */
const LARGE_EQUIPMENT = 2;
/** La superficie de apoyo queda algo más grande que el equipo. */
const FIT_MARGIN = 1.15;

/**
 * Plataforma proporcional: el modelo se escala sin deformarse para que el equipo apoye a la altura pedida; si así no
 * cabe, crece lo necesario (y el equipo sube un poco más). Un equipo que no cabe bajo el techo del skid va en la torre.
 */
export function fitPlatform(name: string, size: Size3, requestedHeight: number): PlatformPlacement {
  const preferred = platformByName(name) ?? (size.y > Math.max(size.x, size.z) || Math.max(size.x, size.z) > LARGE_EQUIPMENT ? 'tower' : 'skid');
  if (preferred === 'skid') {
    const skid = fitTo('skid', size, requestedHeight, 0);
    if (size.y <= PLATFORMS.skid.clearance * skid.scale) return skid;
  }
  return fitTo('tower', size, requestedHeight, 0);
}

/**
 * Skid compartido: `upper` en el nivel superior y `lower` en el inferior, en la misma vertical. Una sola escala para los
 * dos niveles: la de la altura pedida, o más si alguno no cabe en el ancho del skid o bajo su techo o su piso superior.
 * Nunca pasa a la torre: el equipo de abajo necesita el nivel inferior del skid.
 */
export function fitSharedSkid(upper: Size3, lower: Size3, requestedHeight: number, belowId: string): PlatformPlacement {
  const spec = PLATFORMS.skid;
  const footprint = { x: Math.max(upper.x, lower.x), y: 0, z: Math.max(upper.z, lower.z) };
  const headroom = Math.max(upper.y / spec.clearance, lower.y / spec.lower!.clearance);
  return { ...fitTo('skid', footprint, requestedHeight, headroom), belowId };
}

function fitTo(kind: PlatformKind, size: Size3, requestedHeight: number, minScale: number): PlatformPlacement {
  const spec = PLATFORMS[kind];
  const rotation = size.z > size.x && spec.deck.x !== spec.deck.z ? 90 : 0;
  const deck = rotation ? { x: spec.deck.z, z: spec.deck.x } : spec.deck;
  const half = rotation ? { x: spec.half.z, z: spec.half.x } : spec.half;
  const heightScale = requestedHeight / spec.seatHeight;
  const fitScale = Math.max(size.x / deck.x, size.z / deck.z) * FIT_MARGIN;
  const scale = Math.max(heightScale, fitScale, minScale);
  return {
    kind,
    scale,
    rotation,
    seatHeight: spec.seatHeight * scale,
    lowerSeatHeight: spec.lower ? spec.lower.seatHeight * scale : null,
    belowId: null,
    height: spec.height * scale,
    half: { x: half.x * scale, z: half.z * scale },
    grown: scale > heightScale + 1e-6,
  };
}
