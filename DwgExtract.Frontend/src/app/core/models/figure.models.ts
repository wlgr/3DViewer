export type FigureGroup = 'proceso' | 'entorno';

/** Figura del catálogo `assets/diagram-builder-3d/figures-catalog.json`; `id` es la ruta del .glb sin extensión. */
export interface Figure {
  id: string;
  label: string;
  group: FigureGroup;
}
