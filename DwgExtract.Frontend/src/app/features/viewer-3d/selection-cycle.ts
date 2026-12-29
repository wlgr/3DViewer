/** Objeto seleccionable de la vista 3D (mismo forma que SceneTarget del motor, sin importar three.js). */
export interface ViewerTarget {
  kind: 'equipment' | 'pipe';
  id: string;
}

/**
 * Clic sobre la vista: el primero selecciona (tiñe) y el segundo sobre lo mismo abre sus propiedades; un clic en el
 * vacío quita la selección.
 */
export function nextSelection(
  current: ViewerTarget | null,
  clicked: ViewerTarget | null,
): { selection: ViewerTarget | null; openDialog: boolean } {
  if (!clicked) return { selection: null, openDialog: false };
  if (current && current.kind === clicked.kind && current.id === clicked.id) return { selection: current, openDialog: true };
  return { selection: { kind: clicked.kind, id: clicked.id }, openDialog: false };
}

/**
 * Entidades del DWG que forman una tubería 3D, a partir de los ids de sus flechas: la continuidad agrega "#n" a los
 * tramos partidos y las líneas sueltas usadas como tubería llevan el prefijo "L" (ver dwg-scene-adapter).
 */
export function entityIdsOfRun(arrowIds: readonly string[], lineIds: ReadonlySet<string>): string[] {
  const ids = arrowIds.map((arrowId) => {
    const base = arrowId.replace(/(#\d+)+$/, ''); // cruzar vacíos y cortar en sólidos pueden partir dos veces
    return base.startsWith('L') && lineIds.has(base.slice(1)) ? base.slice(1) : base;
  });
  return [...new Set(ids)];
}
