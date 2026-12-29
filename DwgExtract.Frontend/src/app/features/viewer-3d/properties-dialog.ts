import { Component, ElementRef, afterNextRender, computed, effect, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PropertySection, PropertySheet } from '../../core/models/drawing.models';

let nextId = 0;

/**
 * Propiedades de lo seleccionado en la vista 3D, en un <dialog> modal nativo (foco atrapado, Esc y clic en el fondo
 * cierran). Una tubería 3D puede unir varias líneas del DWG: cada una va en su pestaña. Las propiedades sin valor van
 * plegadas al final de su sección.
 */
@Component({
  selector: 'app-properties-dialog',
  imports: [RouterLink],
  template: `
    <dialog #dialog class="dialog" [attr.aria-labelledby]="titleId" (close)="closed.emit()" (click)="onBackdrop($event)">
      @if (sheet(); as s) {
        <header class="head">
          <div>
            <h2 [id]="titleId">{{ s.name }}</h2>
            @if (s.subtitle) {
              <p class="muted small">{{ s.subtitle }}</p>
            }
          </div>
          <button type="button" class="btn btn-sm close" aria-label="Cerrar" (click)="close()">✕</button>
        </header>

        @if (sheets().length > 1) {
          <div class="tabs" role="tablist" aria-label="Líneas del dibujo que forman esta tubería">
            @for (tab of sheets(); track $index) {
              <button
                type="button"
                role="tab"
                class="tab"
                [class.active]="$index === activeIndex()"
                [attr.aria-selected]="$index === activeIndex()"
                (click)="active.set($index)"
              >
                {{ tab.name }}
              </button>
            }
          </div>
        }

        <div class="body" role="tabpanel">
          @for (section of sections(); track section.title) {
            <section>
              <h3>{{ section.title }}</h3>
              @if (section.items.length > 0) {
                <dl>
                  @for (item of section.items; track $index) {
                    <div><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div>
                  }
                </dl>
              }
              @if (section.empty.length > 0) {
                <details>
                  <summary>Sin valor ({{ section.empty.length }})</summary>
                  <p class="muted small empty">{{ section.empty.join(' · ') }}</p>
                </details>
              }
            </section>
          } @empty {
            <p class="muted">Sin propiedades.</p>
          }
        </div>

        @if (changeFigure(); as link) {
          <footer class="foot">
            <a class="btn btn-primary" [routerLink]="['/drawings', link.drawingId, 'assign']" [queryParams]="{ focus: link.componentId }">
              Cambiar figura
            </a>
          </footer>
        }
      }
    </dialog>
  `,
  styles: `
    .dialog { width: min(640px, 92vw); max-height: 85vh; padding: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); box-shadow: 0 12px 32px rgb(16 24 40 / 22%); }
    .dialog::backdrop { background: rgb(15 23 42 / 35%); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1rem 1.25rem 0.5rem; }
    h2 { margin: 0; font-size: 1.15rem; word-break: break-word; }
    .head p { margin: 0.2rem 0 0; }
    .tabs { display: flex; flex-wrap: wrap; gap: 0.25rem; padding: 0 1.25rem; border-bottom: 1px solid var(--border); }
    .tab { border: 0; background: none; padding: 0.4rem 0.6rem; cursor: pointer; border-bottom: 2px solid transparent; font: inherit; }
    .tab.active { border-bottom-color: var(--primary); font-weight: 600; }
    .body { padding: 0.5rem 1.25rem 1rem; overflow-y: auto; max-height: calc(85vh - 9rem); }
    h3 { font-size: 0.95rem; margin: 0.9rem 0 0.4rem; }
    dl { display: grid; grid-template-columns: minmax(8rem, max-content) 1fr; gap: 0.25rem 1rem; margin: 0; }
    dl div { display: contents; }
    dt { color: var(--text-muted); }
    dd { margin: 0; word-break: break-word; }
    details { margin-top: 0.4rem; }
    summary { cursor: pointer; color: var(--text-muted); font-size: 0.9rem; }
    .empty { margin: 0.3rem 0 0; }
    .foot { display: flex; justify-content: flex-end; padding: 0.75rem 1.25rem 1rem; border-top: 1px solid var(--border); }
  `,
})
export class PropertiesDialog {
  /** Fichas de lo seleccionado (más de una si la tubería 3D une varias líneas del DWG). */
  readonly sheets = input.required<PropertySheet[]>();
  /** Secciones propias de la vista 3D (figura, conexiones, línea, tramo); van después de "General". */
  readonly extras = input<PropertySection[]>([]);
  readonly changeFigure = input<{ drawingId: string; componentId: string } | null>(null);
  readonly closed = output<void>();

  protected readonly titleId = `properties-dialog-title-${nextId++}`;
  protected readonly active = signal(0);
  protected readonly activeIndex = computed(() => Math.min(this.active(), Math.max(this.sheets().length - 1, 0)));
  protected readonly sheet = computed(() => this.sheets()[this.activeIndex()] ?? null);
  protected readonly sections = computed(() => {
    const sections = this.sheet()?.sections ?? [];
    const extras = this.extras().filter((extra) => extra.items.length > 0);
    if (extras.length === 0) return sections;
    const general = sections.findIndex((s) => s.title === 'General');
    return [...sections.slice(0, general + 1), ...extras, ...sections.slice(general + 1)];
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
    effect(() => {
      this.sheets();
      this.active.set(0);
    });
  }

  close(): void {
    this.dialog().nativeElement.close(); // dispara (close) → closed
  }

  /** Un clic fuera del contenido cae sobre el propio <dialog> (su fondo): cierra. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }
}
