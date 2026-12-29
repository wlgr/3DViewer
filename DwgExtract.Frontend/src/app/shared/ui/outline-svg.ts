import { Component, computed, input } from '@angular/core';
import { OutlineDto } from '../../core/models/drawing.models';

/** Dibuja la silueta 2D de un símbolo (Y del dibujo hacia arriba) ajustada a su caja. */
@Component({
  selector: 'app-outline-svg',
  template: `
    <svg
      [attr.viewBox]="view().viewBox"
      [attr.width]="size()"
      [attr.height]="size()"
      role="img"
      [attr.aria-label]="label()"
      preserveAspectRatio="xMidYMid meet"
    >
      <g [attr.transform]="'scale(1,-1)'" [attr.stroke-width]="view().stroke">
        @if (view().path) {
          <path [attr.d]="view().path" fill="none" stroke="currentColor" stroke-linecap="round" />
        }
        @for (c of outline().circles; track $index) {
          <circle [attr.cx]="c[0]" [attr.cy]="c[1]" [attr.r]="c[2]" fill="none" stroke="currentColor" />
        }
      </g>
    </svg>
  `,
  styles: `
    :host { display: inline-flex; color: var(--text); }
    svg { overflow: visible; }
  `,
})
export class OutlineSvg {
  readonly outline = input.required<OutlineDto>();
  readonly size = input(40);
  readonly label = input('Silueta del símbolo');

  protected readonly view = computed(() => {
    const { segments, circles } = this.outline();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x1, y1, x2, y2] of segments) {
      minX = Math.min(minX, x1, x2); maxX = Math.max(maxX, x1, x2);
      minY = Math.min(minY, y1, y2); maxY = Math.max(maxY, y1, y2);
    }
    for (const [cx, cy, r] of circles) {
      minX = Math.min(minX, cx - r); maxX = Math.max(maxX, cx + r);
      minY = Math.min(minY, cy - r); maxY = Math.max(maxY, cy + r);
    }
    if (!Number.isFinite(minX)) return { viewBox: '-1 -1 2 2', path: '', stroke: 0.05 };
    const span = Math.max(maxX - minX, maxY - minY, 1e-6);
    const pad = span * 0.08;
    // El grupo se espeja en Y: la caja va de -maxY a -minY
    const viewBox = `${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}`;
    const path = segments.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join('');
    return { viewBox, path, stroke: span / 30 };
  });
}
