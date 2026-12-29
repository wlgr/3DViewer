import { DiagramPosition3d, DiagramRotation3d, GROUND_POSITION_3D } from './diagram-svg.models';

/** Lo que las reglas de "Posición 3D" necesitan de cada imagen del diagrama (celda del diagramador o imagen del SVG). */
export interface Position3dNode {
  id: string;
  /** Nombre que ve el usuario (activo o nombre de la imagen). */
  label: string;
  /** Solo los equipos pueden ir encima de otro, servir de base o elevarse. */
  isEquipment: boolean;
  position3d: DiagramPosition3d;
}

export interface Position3dIssue {
  id: string;
  message: string;
}

/** Altura máxima (m) que acepta el diagramador para "Sobre plataforma" y para la separación sobre la base. */
export const MAX_ELEVATION_3D = 100;

/**
 * Sigue la cadena de bases desde `baseId` (la base de la base...): true si vuelve a `id`, es decir, si poner `id` sobre
 * `baseId` formaría un ciclo. Una cadena que se corta (base inexistente) o que ya tiene su propio ciclo no lo forma.
 */
export function createsCycle(id: string, baseId: string, nodes: ReadonlyMap<string, Position3dNode>): boolean {
  const visited = new Set<string>();
  let current: string | null = baseId;
  while (current && !visited.has(current)) {
    if (current === id) return true;
    visited.add(current);
    const node = nodes.get(current);
    current = node?.position3d.mode === 'on-top' ? node.position3d.baseId : null;
  }
  return false;
}

/** Por qué `baseId` no puede ser la base de `id`; null si puede. */
export function baseRejection(id: string, baseId: string, nodes: ReadonlyMap<string, Position3dNode>): string | null {
  if (baseId === id) return 'Un equipo no puede ir sobre sí mismo.';
  const base = nodes.get(baseId);
  if (!base) return 'El equipo base ya no está en el diagrama.';
  if (!base.isEquipment) return 'Solo se puede poner encima de un equipo (no de mediciones, textos, segmentos o imágenes importadas).';
  if (createsCycle(id, baseId, nodes)) return `"${base.label}" ya está, directa o indirectamente, sobre este equipo.`;
  return null;
}

/**
 * Por qué `lowerId` no puede ir en el nivel inferior del skid de `id` ("Sobre plataforma"); null si puede. Tiene que ser
 * otro equipo, en el suelo y que no esté ya bajo la plataforma de otro equipo (un skid tiene un solo nivel inferior).
 */
export function lowerRejection(id: string, lowerId: string, nodes: ReadonlyMap<string, Position3dNode>): string | null {
  if (lowerId === id) return 'Un equipo no puede ir debajo de sí mismo.';
  const lower = nodes.get(lowerId);
  if (!lower) return 'El equipo del nivel inferior ya no está en el diagrama.';
  if (!lower.isEquipment) return 'En el nivel inferior solo puede ir un equipo (no mediciones, textos, segmentos o imágenes importadas).';
  if (lower.position3d.mode !== 'ground') return `"${lower.label}" no está en el suelo: el nivel inferior del skid queda a ras del suelo.`;
  const other = [...nodes.values()].find((node) => node.id !== id && node.position3d.mode === 'elevated' && node.position3d.baseId === lowerId);
  if (other) return `"${lower.label}" ya está bajo la plataforma de "${other.label}".`;
  return null;
}

/**
 * Problemas de "Posición 3D" del diagrama: sin base, base borrada o que no es un equipo, ciclos, "Sobre plataforma" sin
 * altura y un nivel inferior inválido. En la vista 3D esos equipos quedarían en el suelo (o la plataforma, sin el equipo
 * de abajo); aquí se avisan para corregirlos antes de guardar.
 */
export function validatePositions3d(nodes: readonly Position3dNode[]): Position3dIssue[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return nodes.flatMap((node) => {
    const { mode, baseId, elevation } = node.position3d;
    if (mode === 'elevated' && !(elevation > 0)) return [{ id: node.id, message: `"${node.label}" está sobre plataforma pero no tiene altura.` }];
    if (mode === 'elevated') {
      const rejection = baseId ? lowerRejection(node.id, baseId, byId) : null;
      return rejection ? [{ id: node.id, message: `"${node.label}": ${rejection}` }] : [];
    }
    if (mode !== 'on-top') return [];
    if (!baseId) return [{ id: node.id, message: `"${node.label}" está configurado sobre otro equipo pero no tiene base.` }];
    const rejection = baseRejection(node.id, baseId, byId);
    return rejection ? [{ id: node.id, message: `"${node.label}": ${rejection}` }] : [];
  });
}

/** Atributos que se guardan en el `<image>` del equipo (los que lee la vista 3D); vacío para "En el suelo". */
export function position3dAttributes(position: DiagramPosition3d | undefined): Record<string, string> {
  if (!position || position.mode === 'ground') return {};
  const attributes: Record<string, string> = { posicion3d: position.mode };
  // La base ('on-top') o el equipo del nivel inferior del skid ('elevated')
  if (position.baseId) attributes['posicion3dBaseId'] = position.baseId;
  if (position.elevation > 0) attributes['elevacion3d'] = String(position.elevation);
  return attributes;
}

/** Todos los atributos de "Posición 3D", para quitarlos antes de escribir los vigentes. */
export const POSITION_3D_ATTRIBUTES = ['posicion3d', 'posicion3dBaseId', 'elevacion3d', 'rotacion3d'] as const;

/** Atributo del giro manual (en grados, sentido horario visto desde arriba); vacío para el giro automático. */
export function rotation3dAttributes(rotation: DiagramRotation3d | undefined): Record<string, string> {
  return rotation === undefined ? {} : { rotacion3d: String(rotation) };
}

/** "Sobre 48-TK-144 (+0.5 m)", "Sobre plataforma a 2.5 m" ("..., sobre 48-P-142A" con equipo abajo) o "En el suelo". */
export function describePosition3d(position: DiagramPosition3d | undefined, labelOf: (id: string) => string | null): string {
  const { mode, baseId, elevation } = position ?? GROUND_POSITION_3D;
  if (mode === 'elevated') {
    const lower = baseId ? labelOf(baseId) : null;
    return `Sobre plataforma a ${formatMeters(elevation)}${lower ? `, sobre ${lower}` : ''}`;
  }
  if (mode === 'on-top') {
    const base = baseId ? labelOf(baseId) : null;
    if (!base) return 'Sobre otro equipo (sin base)';
    return elevation > 0 ? `Sobre ${base} (+${formatMeters(elevation)})` : `Sobre ${base}`;
  }
  return 'En el suelo';
}

function formatMeters(value: number): string {
  return `${Number(value.toFixed(2))} m`;
}
