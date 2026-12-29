import { Component, computed, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { DrawingSummary } from '../../core/models/drawing.models';

/** Reporte de lectura: qué se encontró en el archivo y qué no se pudo representar. */
@Component({
  selector: 'app-drawing-report',
  imports: [DecimalPipe],
  template: `
    @let s = summary();
    <section class="card report" aria-labelledby="report-title">
      <h2 id="report-title">{{ s.source.fileName }}</h2>
      <dl class="facts">
        <div><dt>Producto</dt><dd>{{ s.source.producer }}</dd></div>
        <div><dt>Versión</dt><dd>{{ s.source.version }}</dd></div>
        <div><dt>Unidades</dt><dd>{{ s.source.units }}</dd></div>
        <div><dt>Tuberías</dt><dd>{{ s.counts.pipes | number }}</dd></div>
        <div><dt>Componentes</dt><dd>{{ s.counts.components | number }}</dd></div>
        <div><dt>Tipos de elemento</dt><dd>{{ s.counts.groups | number }}</dd></div>
        <div><dt>Líneas</dt><dd>{{ s.counts.lines | number }}</dd></div>
        <div><dt>Textos</dt><dd>{{ s.counts.texts | number }}</dd></div>
      </dl>

      @if (!s.source.proxyGraphics) {
        <p class="alert alert-warning">
          El archivo se guardó con PROXYGRAPHICS=0: los objetos inteligentes (Plant 3D, MEP…) llegan sin geometría.
          Pida el archivo guardado con PROXYGRAPHICS=1 o exportado con EXPORTTOAUTOCAD.
        </p>
      }

      @if (unhandled().length > 0) {
        <details>
          <summary>Elementos no representados ({{ unhandledTotal() | number }})</summary>
          <ul>
            @for (item of unhandled(); track item.name) {
              <li>{{ item.name }}: {{ item.count | number }}</li>
            }
          </ul>
        </details>
      }
      @if (s.source.warnings.length > 0) {
        <details>
          <summary>Avisos de lectura ({{ s.source.warnings.length }})</summary>
          <ul class="warnings">
            @for (warning of s.source.warnings; track $index) {
              <li>{{ warning }}</li>
            }
          </ul>
        </details>
      }
    </section>
  `,
  styles: `
    .report { margin-top: 1rem; }
    h2 { font-size: 1.15rem; margin-bottom: 0.75rem; overflow-wrap: anywhere; }
    .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 0.6rem 1rem; margin: 0 0 0.75rem; }
    dt { font-size: 0.8rem; color: var(--text-muted); }
    dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
    details { margin-top: 0.5rem; }
    summary { cursor: pointer; font-weight: 500; }
    .warnings li { overflow-wrap: anywhere; }
  `,
})
export class DrawingReport {
  readonly summary = input.required<DrawingSummary>();

  protected readonly unhandled = computed(() =>
    Object.entries(this.summary().source.unhandled)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count),
  );
  protected readonly unhandledTotal = computed(() => this.unhandled().reduce((sum, item) => sum + item.count, 0));
}
