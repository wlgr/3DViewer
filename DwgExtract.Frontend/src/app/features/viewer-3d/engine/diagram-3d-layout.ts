import { DiagramImage2D, DiagramRect } from '../../../shared/diagram-3d/diagram-svg.models';
import { DiagramBounds, rectToDiagramBounds } from './diagram-3d-camera';
import { EquipmentRotation, rotatedSize } from './diagram-3d-orientation';
import { fitPlatform, fitSharedSkid, PlatformPlacement } from './diagram-3d-platforms';
import { platformByName } from '../../../shared/diagram-3d/diagram-platform';

/** Ícono: cada modelo cabe en el rectángulo de su ícono. Real: cada modelo con su tamaño en metros. */
export type ScaleMode = 'icon' | 'real';

export interface Size3 {
  x: number;
  y: number;
  z: number;
}

export interface EquipmentPlacement {
  id: string;
  name: string;
  label: string;
  hasModel: boolean;
  /** Centro de la base del equipo, en metros. */
  position: Size3;
  /** Escala uniforme aplicada al modelo (1 = tamaño real). */
  scale: number;
  /** Giro del modelo sobre su eje vertical (Fase 9: hacia sus tuberías). */
  rotation: EquipmentRotation;
  /** Medidas finales (ya escaladas y giradas) en metros. */
  size: Size3;
  /** Losa de concreto bajo el equipo (solo los que van en el suelo). */
  pad: { width: number; depth: number } | null;
  /** Equipo sobre el que descansa ("Sobre otro equipo"); null si va en el suelo o sobre plataforma. */
  stackedOn: string | null;
  /** Plataforma (skid o torre) que sostiene a un equipo "Sobre plataforma", escalada para él. */
  platform: PlatformPlacement | null;
  /** Equipo "Sobre plataforma" en cuyo skid va este, en el nivel inferior; null si no. */
  underPlatformOf: string | null;
}

export interface DiagramLayout {
  /** k efectivo: en modo Real puede ser mayor que el configurado para que los equipos no se encimen. */
  pxToMeters: number;
  placements: EquipmentPlacement[];
  /** Pares de equipos (por etiqueta) que ocupan el mismo espacio. */
  collisions: [string, string][];
  warnings: string[];
  bounds: DiagramBounds;
}

export interface LayoutOptions {
  mode: ScaleMode;
  pxToMeters: number;
  /** Medidas reales (sin escalar) de los modelos disponibles, por nombre de ícono. */
  modelSizes: Map<string, Size3>;
  /** Rectángulo del diagrama completo en píxeles (incluye flechas), para el tamaño del área. */
  contentBounds: DiagramRect | null;
  /** Giro de cada equipo (por id); sin dato, 0° (como su ícono). */
  rotations?: Map<string, EquipmentRotation>;
}

/** Alto de las losas de concreto: los equipos en el suelo quedan sobre ellas. */
export const PAD_HEIGHT = 0.15;
/** Margen de la losa alrededor del equipo (m). */
export const PAD_MARGIN = 0.3;
/** Separación mínima entre equipos vecinos en modo Real, como fracción de su tamaño. */
const REAL_MODE_GAP = 1.1;
/** El k automático del modo Real no pasa de este múltiplo del configurado (íconos encimados en el 2D lo dispararían). */
const MAX_AUTO_K_FACTOR = 4;
/** Alto de la caja de los equipos sin modelo, como fracción del lado menor de su ícono. */
const FALLBACK_HEIGHT_RATIO = 0.8;

interface Footprint {
  image: DiagramImage2D;
  hasModel: boolean;
  scale: number;
  rotation: EquipmentRotation;
  size: Size3;
}

interface ResolvedPlacement {
  position: Size3;
  onGround: boolean;
  stackedOn: string | null;
  platform: PlatformPlacement | null;
  underPlatformOf: string | null;
}

/**
 * Calcula dónde va cada equipo en 3D: posición en el piso (centro del ícono × k), escala según el modo, altura según
 * su "Posición 3D" (suelo, sobre otro equipo o sobre plataforma) y los equipos que se encimarían.
 */
export function computeDiagramLayout(images: DiagramImage2D[], options: LayoutOptions): DiagramLayout {
  const equipment = images.filter((image) => image.kind === 'equipment');
  const warnings: string[] = [];
  const baseK = options.pxToMeters;

  const footprintAt = (k: number) => equipment.map((image) => computeFootprint(image, options, k, baseK));
  // En modo Real el k automático separa lo que cada equipo ocupa en el suelo, plataformas incluidas
  const pxToMeters = options.mode === 'real' ? computeRealModeK(floorFootprints(footprintAt(baseK)), baseK) : baseK;
  const footprints = footprintAt(pxToMeters);
  const byId = new Map(footprints.map((footprint) => [footprint.image.id, footprint]));
  const { upperOf, lowerOf, problems } = pairSharedSkids(footprints);
  warnings.push(...problems);

  const resolved = new Map<string, ResolvedPlacement>();
  const resolving = new Set<string>();
  const placementOf = (footprint: Footprint): ResolvedPlacement => {
    const { image } = footprint;
    const cached = resolved.get(image.id);
    if (cached) return cached;

    const ground: ResolvedPlacement = {
      position: { x: image.center.x * pxToMeters, y: PAD_HEIGHT, z: image.center.y * pxToMeters },
      onGround: true,
      stackedOn: null,
      platform: null,
      underPlatformOf: null,
    };
    const { mode, baseId, elevation } = image.position3d;
    let result = ground;
    const upper = upperOf.get(image.id);
    if (upper) {
      // En el nivel inferior del skid de otro equipo: sin losa, a la altura de esa base
      const { platform } = placementOf(upper);
      result = { ...ground, position: { ...ground.position, y: platform!.lowerSeatHeight! }, onGround: false, underPlatformOf: upper.image.id };
    } else if (mode === 'elevated') {
      // Sobre plataforma: el equipo apoya donde quede la plataforma escalada para él; con un equipo abajo, comparten el
      // skid y este se centra sobre el de abajo
      const lower = lowerOf.get(image.id);
      const platform = lower ? fitSharedSkid(footprint.size, lower.size, elevation, lower.image.id) : fitPlatform(image.name, footprint.size, elevation);
      if (platform.grown) {
        warnings.push(`"${labelOf(image)}": la plataforma se agrandó para que quepa${lower ? 'n los equipos' : ' el equipo'}; queda a ${platform.seatHeight.toFixed(2)} m en vez de ${elevation} m.`);
      }
      const at = lower ? { x: lower.image.center.x * pxToMeters, z: lower.image.center.y * pxToMeters } : ground.position;
      result = { ...ground, position: { x: at.x, y: platform.seatHeight, z: at.z }, onGround: false, platform };
    } else if (mode === 'on-top') {
      const base = baseId ? byId.get(baseId) : undefined;
      if (!base) {
        warnings.push(`"${labelOf(image)}" está configurado sobre un equipo que no existe en el diagrama: se colocó en el suelo.`);
      } else if (resolving.has(image.id)) {
        // Ciclo (A sobre B y B sobre A): se corta aquí y este equipo queda en el suelo
        warnings.push(`"${labelOf(image)}" forma un ciclo de equipos apilados: se colocó en el suelo.`);
      } else {
        resolving.add(image.id);
        const basePlacement = placementOf(base);
        resolving.delete(image.id);
        // Si el ciclo se cortó en este mismo equipo, ya quedó resuelto (en el suelo) durante la llamada
        const settled = resolved.get(image.id);
        if (settled) return settled;
        const { position } = basePlacement;
        result = { position: { x: position.x, y: position.y + base.size.y + elevation, z: position.z }, onGround: false, stackedOn: base.image.id, platform: null, underPlatformOf: null };
      }
    }
    resolved.set(image.id, result);
    return result;
  };

  const placements: EquipmentPlacement[] = footprints.map((footprint) => {
    const { position, onGround, stackedOn, platform, underPlatformOf } = placementOf(footprint);
    return {
      id: footprint.image.id,
      name: footprint.image.name,
      label: labelOf(footprint.image),
      hasModel: footprint.hasModel,
      position,
      scale: footprint.scale,
      rotation: footprint.rotation,
      size: footprint.size,
      pad: onGround ? { width: footprint.size.x + PAD_MARGIN * 2, depth: footprint.size.z + PAD_MARGIN * 2 } : null,
      stackedOn,
      platform,
      underPlatformOf,
    };
  });

  return {
    pxToMeters,
    placements,
    collisions: findCollisions(placements),
    warnings,
    bounds: computeBounds(placements, options.contentBounds, pxToMeters),
  };
}

function computeFootprint(image: DiagramImage2D, options: LayoutOptions, k: number, baseK: number): Footprint {
  const unrotatedSize = options.modelSizes.get(image.name);
  const iconWidth = image.rect.width;
  const iconDepth = image.rect.height;

  if (!unrotatedSize || unrotatedSize.x <= 0 || unrotatedSize.z <= 0) {
    // Sin modelo: caja del tamaño del ícono (en modo Real con el k configurado, para no inflarla junto con el diagrama)
    const boxK = options.mode === 'real' ? baseK : k;
    const height = Math.min(iconWidth, iconDepth) * boxK * FALLBACK_HEIGHT_RATIO;
    return { image, hasModel: false, scale: 1, rotation: 0, size: { x: iconWidth * boxK, y: height, z: iconDepth * boxK } };
  }

  // Girado 90° o 270°, el modelo ocupa su profundidad a lo ancho: se ajusta al ícono con las medidas ya giradas
  const rotation = options.rotations?.get(image.id) ?? 0;
  const modelSize = rotatedSize(unrotatedSize, rotation);
  const scale = options.mode === 'real' ? 1 : Math.min((iconWidth * k) / modelSize.x, (iconDepth * k) / modelSize.z);
  return { image, hasModel: true, scale, rotation, size: { x: modelSize.x * scale, y: modelSize.y * scale, z: modelSize.z * scale } };
}

/**
 * Menor k para que ningún par de equipos en el suelo se encime: dos rectángulos dejan de cruzarse cuando se separan en x
 * o en z lo suficiente, así que cada par exige el menor de esos dos k. Se usa el mayor de todos los pares, con tope.
 */
export function computeRealModeK(footprints: { image: DiagramImage2D; size: Size3 }[], baseK: number): number {
  let required = baseK;
  for (let i = 0; i < footprints.length; i++) {
    for (let j = i + 1; j < footprints.length; j++) {
      const a = footprints[i];
      const b = footprints[j];
      const dx = Math.abs(a.image.center.x - b.image.center.x);
      const dy = Math.abs(a.image.center.y - b.image.center.y);
      const kx = dx > 0 ? (((a.size.x + b.size.x) / 2) * REAL_MODE_GAP) / dx : Infinity;
      const kz = dy > 0 ? (((a.size.z + b.size.z) / 2) * REAL_MODE_GAP) / dy : Infinity;
      required = Math.max(required, Math.min(kx, kz));
    }
  }
  return Math.min(required, baseK * MAX_AUTO_K_FACTOR);
}

/** Equipos cuyos rectángulos en el suelo se cruzan: los de los que van en el suelo y los de las plataformas (los apilados no ocupan piso). */
export function findCollisions(placements: EquipmentPlacement[]): [string, string][] {
  // Lo que ocupa cada uno en el suelo: el equipo (si va en el suelo) o su plataforma
  const onGround = placements.flatMap((p) => {
    if (p.pad) return [{ label: p.label, x: p.position.x, z: p.position.z, halfX: p.size.x / 2, halfZ: p.size.z / 2 }];
    if (p.platform) return [{ label: p.label, x: p.position.x, z: p.position.z, halfX: p.platform.half.x, halfZ: p.platform.half.z }];
    return [];
  });
  const collisions: [string, string][] = [];
  const tolerance = 0.01;
  for (let i = 0; i < onGround.length; i++) {
    for (let j = i + 1; j < onGround.length; j++) {
      const a = onGround[i];
      const b = onGround[j];
      const overlapX = a.halfX + b.halfX - Math.abs(a.x - b.x);
      const overlapZ = a.halfZ + b.halfZ - Math.abs(a.z - b.z);
      if (overlapX > tolerance && overlapZ > tolerance) collisions.push([a.label, b.label]);
    }
  }
  return collisions;
}

function computeBounds(placements: EquipmentPlacement[], contentBounds: DiagramRect | null, pxToMeters: number): DiagramBounds {
  const bounds = contentBounds ? rectToDiagramBounds(contentBounds, pxToMeters) : null;
  return placements.reduce<DiagramBounds>(
    (acc, p) => ({
      minX: Math.min(acc.minX, p.position.x - p.size.x / 2),
      minZ: Math.min(acc.minZ, p.position.z - p.size.z / 2),
      maxX: Math.max(acc.maxX, p.position.x + p.size.x / 2),
      maxZ: Math.max(acc.maxZ, p.position.z + p.size.z / 2),
    }),
    bounds ?? { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity },
  );
}

/**
 * Skids compartidos: el equipo del nivel inferior de cada plataforma (uno por skid, en el suelo). Los inválidos se
 * devuelven como avisos y esa plataforma queda sin equipo abajo.
 */
function pairSharedSkids(footprints: Footprint[]): { upperOf: Map<string, Footprint>; lowerOf: Map<string, Footprint>; problems: string[] } {
  const byId = new Map(footprints.map((footprint) => [footprint.image.id, footprint]));
  const upperOf = new Map<string, Footprint>();
  const lowerOf = new Map<string, Footprint>();
  const problems: string[] = [];
  footprints.forEach((footprint) => {
    const { image } = footprint;
    const lowerId = image.position3d.mode === 'elevated' ? image.position3d.baseId : null;
    if (!lowerId) return;
    const lower = byId.get(lowerId);
    const problem = !lower
      ? 'el equipo de su nivel inferior no existe en el diagrama'
      : lower === footprint || lower.image.position3d.mode !== 'ground'
        ? `"${labelOf(lower.image)}" no está en el suelo y no puede ir en el nivel inferior`
        : upperOf.has(lowerId)
          ? `"${labelOf(lower.image)}" ya está bajo la plataforma de "${labelOf(upperOf.get(lowerId)!.image)}"`
          : platformByName(image.name) === 'tower'
            ? 'su plataforma es una torre, sin nivel inferior'
            : null;
    if (problem) {
      problems.push(`"${labelOf(image)}": ${problem}; la plataforma se colocó sin equipo abajo.`);
      return;
    }
    upperOf.set(lowerId, footprint);
    lowerOf.set(image.id, lower!);
  });
  return { upperOf, lowerOf, problems };
}

/**
 * Lo que ocupa cada equipo en el suelo, para separar los equipos en modo Real: los que van en el suelo, su planta; los
 * que van sobre plataforma, la de su plataforma (en modo Real no depende de k: el modelo va a tamaño real); un skid
 * compartido cuenta una sola vez, en el equipo de abajo. Los apilados ("Sobre otro") no ocupan piso propio.
 */
function floorFootprints(footprints: Footprint[]): { image: DiagramImage2D; size: Size3 }[] {
  const { upperOf, lowerOf } = pairSharedSkids(footprints);
  return footprints.flatMap((footprint) => {
    const { image, size } = footprint;
    const { mode, elevation } = image.position3d;
    if (mode === 'on-top' || lowerOf.has(image.id)) return [];
    const upper = upperOf.get(image.id);
    const platform =
      mode === 'elevated'
        ? fitPlatform(image.name, size, elevation)
        : upper
          ? fitSharedSkid(upper.size, size, upper.image.position3d.elevation, image.id)
          : null;
    if (!platform) return [{ image, size }];
    return [{ image, size: { x: Math.max(size.x, platform.half.x * 2), y: size.y, z: Math.max(size.z, platform.half.z * 2) } }];
  });
}

function labelOf(image: DiagramImage2D): string {
  return image.label || image.name;
}
