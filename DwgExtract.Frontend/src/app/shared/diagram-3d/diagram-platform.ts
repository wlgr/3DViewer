/**
 * Plataformas que sostienen a un equipo "Sobre plataforma" en la vista 3D: un skid (bombas y equipos pequeños) o una
 * torre (tanques y equipos grandes). Las medidas son las de los modelos a tamaño real (assets/ de los modelos 3D).
 */
export type PlatformKind = 'skid' | 'tower';

export interface PlatformSpec {
  kind: PlatformKind;
  label: string;
  /** Modelo, relativo a la carpeta de modelos 3D. */
  file: string;
  /** Altura (m) donde apoya el equipo: es la recomendada en el diagramador. */
  seatHeight: number;
  /** Superficie donde cabe el equipo (m; x = largo del modelo). */
  deck: { x: number; z: number };
  /** Alto libre sobre el apoyo (m): el techo del skid; sin techo, Infinity. */
  clearance: number;
  /** Nivel inferior (solo el skid): base a ras del suelo para otro equipo bajo el piso superior, y su alto libre (m). */
  lower: { seatHeight: number; clearance: number } | null;
  /** Alto total del modelo (m), con techo o barandas. */
  height: number;
  /** Media planta del modelo completo alrededor de su origen (m): lo que ocupa en el suelo. */
  half: { x: number; z: number };
}

export const PLATFORMS: Record<PlatformKind, PlatformSpec> = {
  // Skid de dos niveles con techo: arriba, la bomba apoya en su base central (2.35 m) y bajo el techo quedan ~1.65 m;
  // abajo hay otra base (0.2 m) con ~1.7 m libres hasta el piso superior
  skid: { kind: 'skid', label: 'skid de bomba', file: 'assets/pump skid.glb', seatHeight: 2.35, deck: { x: 4.64, z: 2.42 }, clearance: 1.65, lower: { seatHeight: 0.2, clearance: 1.7 }, height: 4.5, half: { x: 2.62, z: 1.46 } },
  // Torre con plataforma de reja y barandas a 3.6 m (la escalera sobresale hacia −z)
  tower: { kind: 'tower', label: 'torre de soporte', file: 'assets/elevated vertical tank support stand tower.glb', seatHeight: 3.6, deck: { x: 3.35, z: 3.35 }, clearance: Infinity, lower: null, height: 4.72, half: { x: 1.73, z: 2.28 } },
};

const SKID_NAMES = /bomba|pump|valvul|toma-muestra|cupon|motor|compresor/i;
const TOWER_NAMES = /tanque|tank|vasija|clarificador|condensador|reboiler|intercambiador|horno|separador|tratador|torre/i;

/** Plataforma según el nombre del ícono: bombas y equipos pequeños → skid; tanques y recipientes → torre; null si no lo indica. */
export function platformByName(name: string): PlatformKind | null {
  if (TOWER_NAMES.test(name)) return 'tower';
  if (SKID_NAMES.test(name)) return 'skid';
  return null;
}

/** Altura recomendada para "Sobre plataforma" según el equipo, con el texto que la explica. */
export function recommendedPlatform(name: string): { height: number; text: string } {
  const kind = platformByName(name);
  if (kind) return { height: PLATFORMS[kind].seatHeight, text: `Recomendado: ${PLATFORMS[kind].seatHeight} m (${PLATFORMS[kind].label})` };
  return {
    height: PLATFORMS.skid.seatHeight,
    text: `Recomendado: ${PLATFORMS.skid.seatHeight} m (skid, equipos pequeños) o ${PLATFORMS.tower.seatHeight} m (torre, equipos grandes)`,
  };
}
