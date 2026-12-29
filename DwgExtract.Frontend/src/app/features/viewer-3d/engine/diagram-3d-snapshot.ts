/**
 * Pinta en un canvas 2D las etiquetas HTML de la vista 3D (CSS2D) tal como se ven: fondo, borde y esquinas de cada
 * elemento y su texto palabra por palabra en la posición que le dio el navegador. Sirve para la imagen descargada:
 * el canvas de WebGL no incluye el HTML que va encima. Cubre los estilos que usan las etiquetas (colores, bordes
 * sólidos o discontinuos, radios, opacidad, recorte y sombra del texto); las sombras de las cajas se omiten.
 */
export function drawHtmlLayer(context: CanvasRenderingContext2D, root: HTMLElement): void {
  const origin = root.getBoundingClientRect();
  const view = { left: 0, top: 0, right: origin.width, bottom: origin.height };
  Array.from(root.children).forEach((child) => paintElement(context, child as HTMLElement, origin, view, 1));
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function paintElement(context: CanvasRenderingContext2D, element: HTMLElement, origin: DOMRect, view: Box, parentOpacity: number): void {
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return;
  const opacity = parentOpacity * parseFloat(style.opacity || '1');
  if (opacity <= 0) return;
  const rect = element.getBoundingClientRect();
  const box = { left: rect.left - origin.left, top: rect.top - origin.top, right: rect.right - origin.left, bottom: rect.bottom - origin.top };
  if (box.right < view.left || box.left > view.right || box.bottom < view.top || box.top > view.bottom) return;

  context.save();
  context.globalAlpha = opacity;
  paintBox(context, box, style);
  // Lo que se sale de un elemento con overflow distinto de visible no se ve (p. ej. títulos con puntos suspensivos)
  if (style.overflow !== 'visible') {
    context.beginPath();
    context.rect(box.left, box.top, box.right - box.left, box.bottom - box.top);
    context.clip();
  }
  element.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) paintText(context, node as Text, origin, style);
    else if (node instanceof HTMLElement) paintElement(context, node, origin, view, opacity);
  });
  context.restore();
}

function paintBox(context: CanvasRenderingContext2D, box: Box, style: CSSStyleDeclaration): void {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, width / 2, height / 2);
  const borderWidth = style.borderTopStyle === 'none' ? 0 : parseFloat(style.borderTopWidth) || 0;
  const hasBackground = !isTransparent(style.backgroundColor);
  if (!hasBackground && !borderWidth) return;

  context.beginPath();
  context.roundRect(box.left + borderWidth / 2, box.top + borderWidth / 2, width - borderWidth, height - borderWidth, radius);
  if (hasBackground) {
    context.fillStyle = style.backgroundColor;
    context.fill();
  }
  if (borderWidth) {
    context.lineWidth = borderWidth;
    context.strokeStyle = style.borderTopColor;
    context.setLineDash(style.borderTopStyle === 'dashed' ? [3 * borderWidth, 2 * borderWidth] : []);
    context.stroke();
    context.setLineDash([]);
  }
}

/** Cada palabra donde el navegador la dejó: así se respetan los saltos de línea y el ajuste de texto. */
function paintText(context: CanvasRenderingContext2D, node: Text, origin: DOMRect, style: CSSStyleDeclaration): void {
  const words = [...node.data.matchAll(/\S+/g)];
  if (!words.length) return;
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  context.textBaseline = 'middle';
  context.fillStyle = style.color;
  // Las etiquetas de texto suelto llevan un halo blanco (text-shadow) para leerse sobre la grava
  const halo = style.textShadow && style.textShadow !== 'none';
  const range = document.createRange();
  words.forEach((word) => {
    range.setStart(node, word.index!);
    range.setEnd(node, word.index! + word[0].length);
    const rect = range.getClientRects()[0];
    if (!rect) return;
    const x = rect.left - origin.left;
    const y = rect.top - origin.top + rect.height / 2;
    if (halo) {
      context.lineWidth = 3;
      context.lineJoin = 'round';
      context.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      context.strokeText(word[0], x, y);
    }
    context.fillText(word[0], x, y);
  });
}

function isTransparent(color: string): boolean {
  return !color || color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color);
}
