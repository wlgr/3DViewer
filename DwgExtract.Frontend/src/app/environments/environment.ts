const origin = typeof window !== 'undefined' ? window.location.origin : '';

export const environment = {
  apiUrl: 'http://localhost:5092/api/',
  diagramBuilder: {
    // Íconos 2D de respaldo cuando una figura no tiene modelo (el motor de SigcoNims los pide como <nombre>.svg)
    imagesUrl: `${origin}/assets/diagram-builder/`,
    // Catálogo de figuras GLB: models-3d.json lista los modelos disponibles, figures-catalog.json los describe
    models3dUrl: `${origin}/assets/diagram-builder-3d/`,
    // Metros por unidad del diagrama 2D. En DWG se recalcula por dibujo (ver dwg-scene-adapter)
    pxToMeters: 0.05,
  },
};
