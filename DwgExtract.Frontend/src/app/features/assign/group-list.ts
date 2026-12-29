import { Component, computed, input, model, signal } from '@angular/core';
import { ComponentGroupDto, FigureAssignment } from '../../core/models/drawing.models';
import { OutlineSvg } from '../../shared/ui/outline-svg';
import { overrideCount } from './assignment-state';

const STATUS_LABEL: Record<string, string> = {
  exact: 'identificado',
  named: 'bloque',
  doubtful: 'dudoso',
  unmatched: 'sin identificar',
};

/** Lista de tipos de elemento (grupos) con su silueta y la figura asignada. */
@Component({
  selector: 'app-group-list',
  imports: [OutlineSvg],
  template: `
    <div class="filters">
      <label class="visually-hidden" for="group-search">Buscar tipo de elemento</label>
      <input id="group-search" class="input" type="search" placeholder="Buscar…" [value]="query()" (input)="query.set($any($event.target).value)" />
      <label class="pending">
        <input type="checkbox" [checked]="onlyPending()" (change)="onlyPending.set($any($event.target).checked)" />
        Solo pendientes
      </label>
    </div>
    <ul class="groups" aria-label="Tipos de elemento">
      @for (g of visible(); track g.key) {
        <li>
          <button
            type="button"
            class="group"
            [class.selected]="g.key === selected()"
            [attr.aria-pressed]="g.key === selected()"
            (click)="selected.set(g.key)"
          >
            <app-outline-svg [outline]="g.outline" [size]="36" [label]="'Silueta de ' + g.label" />
            <span class="info">
              <span class="name">{{ g.label }}</span>
              <span class="meta">
                <span class="badge" [class]="'badge-' + g.matchStatus">{{ statusLabel(g.matchStatus) }}</span>
                × {{ g.count }}
                @if (overrides(g) > 0) {
                  · {{ overrides(g) }} excepciones
                }
              </span>
              <span class="figure" [class.pending-figure]="!assignment().groups[g.key]">
                {{ figureLabel()(assignment().groups[g.key]) }}
              </span>
            </span>
          </button>
        </li>
      } @empty {
        <li class="muted empty">No hay tipos que coincidan.</li>
      }
    </ul>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
    .filters { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; padding-bottom: 0.5rem; }
    .filters .input { flex: 1 1 140px; }
    .pending { font-size: 0.85rem; display: flex; gap: 0.3rem; align-items: center; }
    .groups { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; }
    .group { display: flex; gap: 0.6rem; align-items: center; width: 100%; padding: 0.45rem 0.5rem; border: 1px solid transparent; border-radius: 6px; background: none; text-align: left; font: inherit; color: inherit; cursor: pointer; }
    .group:hover { background: var(--surface-alt); }
    .group.selected { background: var(--primary-soft); border-color: var(--primary); }
    .info { display: flex; flex-direction: column; min-width: 0; }
    .name { font-weight: 600; overflow-wrap: anywhere; }
    .meta { font-size: 0.8rem; color: var(--text-muted); }
    .figure { font-size: 0.8rem; color: var(--success); }
    .pending-figure { color: var(--danger); }
    .empty { padding: 0.5rem; }
  `,
})
export class GroupList {
  readonly groups = input.required<ComponentGroupDto[]>();
  readonly assignment = input.required<FigureAssignment>();
  readonly figureLabel = input.required<(figureId: string | undefined) => string>();
  readonly selected = model<string | null>(null);

  protected readonly query = signal('');
  protected readonly onlyPending = signal(false);

  protected readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    const assigned = this.assignment().groups;
    return this.groups().filter(
      (g) =>
        (!this.onlyPending() || assigned[g.key] === undefined) &&
        (!q || g.label.toLowerCase().includes(q) || g.layers.some((l) => l.toLowerCase().includes(q))),
    );
  });

  protected statusLabel(status: string): string {
    return STATUS_LABEL[status] ?? status;
  }

  protected overrides(group: ComponentGroupDto): number {
    return overrideCount(group, this.assignment());
  }
}
