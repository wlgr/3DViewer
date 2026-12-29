import { Component, computed, input } from '@angular/core';
import { DrawingScene } from '../../core/models/drawing.models';

/** Plano 2D completo, con las instancias del grupo seleccionado resaltadas para que el usuario reconozca qué son. */
@Component({
  selector: 'app-plan-preview',
  template: `
    <svg [attr.viewBox]="base().viewBox" preserveAspectRatio="xMidYMid meet" role="img" [attr.aria-label]="label()">
      <g transform="scale(1,-1)" fill="none" [attr.stroke-width]="base().stroke">
        <path class="lines" [attr.d]="base().lines" />
        <path class="pipes" [attr.d]="base().pipes" />
        <path class="components" [attr.d]="base().components" />
        @for (r of highlighted(); track r.id) {
          <rect
            class="hit"
            [class.focused]="focused().has(r.id)"
            [attr.x]="r.x"
            [attr.y]="r.y"
            [attr.width]="r.w"
            [attr.height]="r.h"
            [attr.stroke-width]="base().stroke * 3"
          />
        }
      </g>
    </svg>
  `,
  styles: `
    :host { display: block; background: #fbfcfd; border: 1px solid var(--border); border-radius: 6px; }
    svg { display: block; width: 100%; height: 100%; }
    .lines { stroke: #b9c1cc; }
    .pipes { stroke: #5b6b80; }
    .components { stroke: #8a96a6; }
    .hit { stroke: #d93025; fill: rgb(217 48 37 / 18%); }
    .hit.focused { stroke: #0b57d0; fill: rgb(11 87 208 / 30%); }
  `,
})
export class PlanPreview {
  readonly scene = input.required<DrawingScene>();
  readonly highlightIds = input<readonly string[]>([]);
  /** Elementos marcados: se resaltan en otro color. */
  readonly focusedIds = input<readonly string[]>([]);
  protected readonly focused = computed(() => new Set(this.focusedIds()));
  readonly label = input('Plano del dibujo');

  /** Geometría fija del plano: se recalcula solo si cambia la escena. */
  protected readonly base = computed(() => {
    const s = this.scene();
    const { min, max } = s.source.extents;
    const w = Math.max(max[0] - min[0], 1e-6);
    const h = Math.max(max[1] - min[1], 1e-6);
    const pad = Math.max(w, h) * 0.02;
    const r = (v: number) => Math.round(v * 100) / 100;
    const poly = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${r(p[0])} ${r(p[1])}`).join('');
    return {
      viewBox: `${min[0] - pad} ${-max[1] - pad} ${w + 2 * pad} ${h + 2 * pad}`,
      stroke: Math.max(w, h) / 900,
      pipes: s.pipes.map((p) => poly(p.vertices)).join(''),
      lines: s.lines.map((l) => poly(l.points)).join(''),
      components: s.components
        .map((c) => `M${r(c.bbox[0])} ${r(c.bbox[1])}H${r(c.bbox[2])}V${r(c.bbox[3])}H${r(c.bbox[0])}Z`)
        .join(''),
    };
  });

  protected readonly highlighted = computed(() => {
    const ids = new Set(this.highlightIds());
    // Los símbolos pequeños se agrandan para que se vean en el plano completo
    const min = Math.max(this.base().stroke * 12, 0);
    return this.scene()
      .components.filter((c) => ids.has(c.id))
      .map((c) => {
        const [x0, y0, x1, y1] = c.bbox;
        const w = Math.max(x1 - x0, min);
        const h = Math.max(y1 - y0, min);
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2;
        return { id: c.id, x: cx - w / 2, y: cy - h / 2, w, h };
      });
  });
}
