import { Component, computed, input, output, signal } from '@angular/core';
import { OMIT_FIGURE, OUTLINE_FIGURE } from '../../core/models/drawing.models';
import { Figure, FigureGroup } from '../../core/models/figure.models';

/** Catálogo de figuras 3D con miniaturas; un clic elige la figura. */
@Component({
  selector: 'app-figure-picker',
  template: `
    <div class="toolbar">
      <div class="tabs" role="group" aria-label="Categoría de figuras">
        <button type="button" class="btn btn-sm" [attr.aria-pressed]="tab() === 'proceso'" (click)="tab.set('proceso')">Proceso</button>
        <button type="button" class="btn btn-sm" [attr.aria-pressed]="tab() === 'entorno'" (click)="tab.set('entorno')">Entorno</button>
      </div>
      <label class="visually-hidden" for="figure-search">Buscar figura</label>
      <input id="figure-search" class="input" type="search" placeholder="Buscar figura…" [value]="query()" (input)="query.set($any($event.target).value)" />
    </div>

    <ul class="grid" aria-label="Figuras disponibles">
      <li>
        <button type="button" class="figure special" [attr.aria-pressed]="selected() === outlineId" [disabled]="disabled()" (click)="picked.emit(outlineId)">
          <span class="thumb symbol" aria-hidden="true">⌗</span>
          <span class="name">Silueta 2D</span>
        </button>
      </li>
      <li>
        <button type="button" class="figure special" [attr.aria-pressed]="selected() === omitId" [disabled]="disabled()" (click)="picked.emit(omitId)">
          <span class="thumb symbol" aria-hidden="true">⊘</span>
          <span class="name">Omitir</span>
        </button>
      </li>
      @for (f of visible(); track f.id) {
        <li>
          <button type="button" class="figure" [attr.aria-pressed]="selected() === f.id" [disabled]="disabled()" (click)="picked.emit(f.id)">
            @if (thumbnails().get(f.id); as url) {
              <img class="thumb" [src]="url" alt="" width="80" height="80" />
            } @else {
              <span class="thumb loading" aria-hidden="true"></span>
            }
            <span class="name">{{ f.label }}</span>
          </button>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 0.5rem; padding-bottom: 0.5rem; }
    .toolbar .input { flex: 1 1 120px; }
    .tabs { display: flex; gap: 0.25rem; }
    .tabs [aria-pressed='true'] { background: var(--primary); border-color: var(--primary); color: #fff; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 0.5rem; overflow-y: auto; }
    .figure { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 0.25rem; padding: 0.4rem; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); font: inherit; color: inherit; cursor: pointer; }
    .figure:hover:not(:disabled) { border-color: var(--primary); }
    .figure[aria-pressed='true'] { border: 2px solid var(--primary); background: var(--primary-soft); }
    .figure:disabled { opacity: 0.5; cursor: not-allowed; }
    .thumb { width: 80px; height: 80px; border-radius: 4px; background: var(--surface-alt); }
    .symbol { display: grid; place-items: center; font-size: 2rem; color: var(--text-muted); }
    .loading { animation: pulse 1.2s ease-in-out infinite; }
    .name { font-size: 0.78rem; text-align: center; overflow-wrap: anywhere; }
    @keyframes pulse { 50% { opacity: 0.5; } }
    @media (prefers-reduced-motion: reduce) { .loading { animation: none; } }
  `,
})
export class FigurePicker {
  readonly figures = input.required<Figure[]>();
  readonly thumbnails = input.required<ReadonlyMap<string, string>>();
  readonly selected = input<string | null>(null);
  readonly disabled = input(false);
  readonly picked = output<string>();

  protected readonly outlineId = OUTLINE_FIGURE;
  protected readonly omitId = OMIT_FIGURE;
  protected readonly tab = signal<FigureGroup>('proceso');
  protected readonly query = signal('');

  protected readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    // Al buscar se ignora la pestaña, para encontrar la figura esté donde esté
    return this.figures().filter((f) => (q ? f.label.toLowerCase().includes(q) || f.id.toLowerCase().includes(q) : f.group === this.tab()));
  });
}
