import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, afterNextRender, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { FigureCatalogService } from '../../core/services/figure-catalog.service';
import { buildXlsx, XLSX_MIME } from '../../shared/export/xlsx';
import type { FlowlineTableRow, NodePipe } from './dwg-process-nodes';
import { FlowlineColumn, FlowlineSort, FlowlineTableSource, nextFlowlineSort, sortFlowlineRows } from './flowline-table';

let nextId = 0;

/**
 * Tabla general de líneas de flujo de todo el dibujo, en un <dialog> modal nativo que ocupa casi toda la ventana: para
 * los tipos de equipo 3D elegidos (por defecto, los pozos), la tubería que sale de cada equipo y el segmento donde
 * desemboca. Se ordena por cualquier columna y se exporta a Excel tal como se ve.
 */
@Component({
  selector: 'app-flowline-table-dialog',
  template: `
    <dialog #dialog class="dialog" [attr.aria-labelledby]="titleId" (close)="closed.emit()" (click)="onBackdrop($event)">
      <header class="head">
        <div>
          <h2 [id]="titleId">Líneas de flujo</h2>
          <p class="muted small">La tubería que sale de cada equipo elegido y el segmento donde desemboca, en todo el dibujo.</p>
        </div>
        <button type="button" class="btn btn-sm" aria-label="Cerrar" (click)="close()">✕</button>
      </header>

      <div class="tools">
        <details #picker class="picker">
          <summary>
            <span class="picker-label">Equipos</span>
            <span class="picker-value">{{ selectionSummary() }}</span>
          </summary>
          <fieldset class="options">
            <legend class="visually-hidden">Tipos de equipo 3D de los que salen las líneas</legend>
            <div class="option-actions">
              <button type="button" class="btn btn-sm" (click)="selectAll()">Todos</button>
              <button type="button" class="btn btn-sm" (click)="selected.set([])">Ninguno</button>
            </div>
            @for (type of types(); track type.figure) {
              <label class="option">
                <input type="checkbox" [checked]="isSelected(type.figure)" (change)="toggle(type.figure, $any($event.target).checked)" />
                <span>{{ type.label }}</span>
                <span class="muted count">{{ type.count }}</span>
              </label>
            } @empty {
              <p class="muted small">Ningún equipo 3D está conectado a una tubería.</p>
            }
          </fieldset>
        </details>

        <p class="small total" role="status">{{ rows().length }} {{ rows().length === 1 ? 'línea de flujo' : 'líneas de flujo' }}</p>
        <button type="button" class="btn btn-primary btn-sm export" [disabled]="rows().length === 0" (click)="exportExcel()">Exportar a Excel</button>
      </div>

      <div class="body" tabindex="0" role="region" [attr.aria-labelledby]="titleId">
        @if (rows().length > 0) {
          <table>
            <caption class="visually-hidden">
              Líneas de flujo del dibujo, ordenadas por {{ sortLabel() }}
            </caption>
            <thead>
              <tr>
                @for (column of columns(); track column.key) {
                  <th scope="col" [attr.aria-sort]="sort().column === column.key ? (sort().direction === 'asc' ? 'ascending' : 'descending') : 'none'">
                    <button type="button" class="sort" (click)="sortBy(column.key)">
                      {{ column.label }}
                      <span class="arrow" aria-hidden="true">{{ sort().column === column.key ? (sort().direction === 'asc' ? '▲' : '▼') : '↕' }}</span>
                    </button>
                  </th>
                }
                <th scope="col" class="action"><span class="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.runId + '|' + row.well) {
                <tr>
                  <td>{{ row.segment }}</td>
                  <td>{{ row.flowline }}</td>
                  <td>{{ row.well }}</td>
                  <td class="action">
                    <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D la línea de flujo ' + row.flowline + ' de ' + row.well" (click)="pick(row)">Ver en 3D</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else if (selected().length === 0) {
          <p class="muted empty">Elija al menos un tipo de equipo.</p>
        } @else {
          <p class="muted empty">Ninguna tubería sale de los equipos elegidos.</p>
        }
      </div>
    </dialog>
  `,
  styles: `
    .dialog { width: 90vw; max-width: 90vw; height: 88vh; max-height: 88vh; padding: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); box-shadow: 0 12px 32px rgb(16 24 40 / 22%); }
    .dialog[open] { display: flex; flex-direction: column; }
    .dialog::backdrop { background: rgb(15 23 42 / 35%); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1rem 1.25rem 0.5rem; }
    h2 { margin: 0; font-size: 1.15rem; }
    .head p { margin: 0.2rem 0 0; }
    .small { font-size: 0.85rem; }
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.5rem 1.25rem 0.75rem; border-bottom: 1px solid var(--border); }
    .total { margin: 0 0 0 auto; }
    .picker { position: relative; }
    .picker summary { display: inline-flex; align-items: center; gap: 0.5rem; min-width: 16rem; max-width: 34rem; padding: 0.35rem 0.6rem; border: 1px solid var(--border); border-radius: 6px; cursor: pointer; list-style: none; }
    .picker summary::-webkit-details-marker { display: none; }
    .picker summary::after { content: '▾'; margin-left: auto; color: var(--text-muted); }
    .picker[open] summary::after { content: '▴'; }
    .picker-label { color: var(--text-muted); font-size: 0.85rem; }
    .picker-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.9rem; }
    .options { position: absolute; z-index: 2; top: calc(100% + 0.25rem); left: 0; min-width: 100%; max-height: 50vh; overflow-y: auto; margin: 0; padding: 0.5rem; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); box-shadow: 0 8px 24px rgb(16 24 40 / 18%); }
    .option-actions { display: flex; gap: 0.4rem; padding-bottom: 0.4rem; margin-bottom: 0.25rem; border-bottom: 1px solid var(--border); }
    .option { display: flex; align-items: center; gap: 0.5rem; padding: 0.3rem 0.25rem; font-size: 0.9rem; white-space: nowrap; cursor: pointer; }
    .option:hover { background: var(--surface-alt); }
    .count { margin-left: auto; padding-left: 1rem; font-size: 0.8rem; }
    .body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 1.25rem 1rem; }
    table { width: 100%; border-collapse: collapse; }
    th { position: sticky; top: 0; z-index: 1; padding: 0; text-align: left; background: var(--surface); box-shadow: inset 0 -1px 0 var(--border); }
    .sort { display: flex; align-items: center; gap: 0.4rem; width: 100%; padding: 0.6rem 0.5rem; border: 0; background: none; font: inherit; font-size: 0.85rem; font-weight: 600; color: var(--text-muted); text-align: left; cursor: pointer; }
    .sort:hover { background: var(--surface-alt); color: var(--text); }
    th[aria-sort='ascending'] .sort, th[aria-sort='descending'] .sort { color: var(--text); }
    .arrow { font-size: 0.7rem; }
    td { padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); word-break: break-word; vertical-align: middle; font-size: 0.9rem; }
    tbody tr:hover td { background: var(--surface-alt); }
    .action { width: 1%; text-align: right; white-space: nowrap; }
    .empty { margin: 2rem 0; text-align: center; }
  `,
})
export class FlowlineTableDialog {
  readonly source = input.required<FlowlineTableSource>();
  /** Nombre del dibujo, para el del archivo exportado. */
  readonly fileName = input('');
  readonly closed = output<void>();
  /** La línea de flujo elegida para verla (seleccionarla) en la vista 3D. */
  readonly pipePicked = output<NodePipe>();

  protected readonly titleId = `flowline-table-title-${nextId++}`;
  private readonly document = inject(DOCUMENT);
  private readonly catalog = inject(FigureCatalogService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly picker = viewChild.required<ElementRef<HTMLDetailsElement>>('picker');

  /** Tipos de equipo con su nombre del catálogo, por nombre. */
  protected readonly types = computed(() =>
    this.source()
      .types.map((type) => ({ ...type, label: this.catalog.label(type.figure) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true })),
  );
  /** Tipos elegidos: al abrir (o si cambia el dibujo), los de los pozos. */
  protected readonly selected = linkedSignal<readonly string[]>(() => this.source().defaults);
  protected readonly sort = signal<FlowlineSort>({ column: 'segment', direction: 'asc' });
  protected readonly rows = computed(() => sortFlowlineRows(this.source().rows(this.selected()), this.sort()));

  /** La columna del equipo se llama "Pozo" mientras solo se elijan pozos. */
  protected readonly equipmentLabel = computed(() => {
    const wells = new Set(this.source().wellFigures);
    const chosen = this.selected();
    return chosen.length > 0 && chosen.every((figure) => wells.has(figure)) ? 'Pozo' : 'Equipo';
  });
  protected readonly columns = computed<{ key: FlowlineColumn; label: string }[]>(() => [
    { key: 'segment', label: 'Segmento' },
    { key: 'flowline', label: 'Línea de flujo' },
    { key: 'well', label: this.equipmentLabel() },
  ]);
  protected readonly sortLabel = computed(() => {
    const { column, direction } = this.sort();
    const label = this.columns().find((c) => c.key === column)?.label ?? '';
    return `${label.toLowerCase()}, ${direction === 'asc' ? 'ascendente' : 'descendente'}`;
  });
  protected readonly selectionSummary = computed(() => {
    const chosen = this.types().filter((type) => this.selected().includes(type.figure));
    if (chosen.length === 0) return 'Ninguno';
    if (chosen.length === this.types().length && chosen.length > 1) return `Todos (${chosen.length})`;
    return chosen.map((type) => type.label).join(', ');
  });

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  close(): void {
    this.dialog().nativeElement.close(); // dispara (close) → closed
  }

  protected isSelected(figure: string): boolean {
    return this.selected().includes(figure);
  }

  protected toggle(figure: string, checked: boolean): void {
    this.selected.update((current) => (checked ? [...new Set([...current, figure])] : current.filter((f) => f !== figure)));
  }

  protected selectAll(): void {
    this.selected.set(this.types().map((type) => type.figure));
  }

  protected sortBy(column: FlowlineColumn): void {
    this.sort.update((current) => nextFlowlineSort(current, column));
  }

  protected pick(row: FlowlineTableRow): void {
    this.pipePicked.emit({ runId: row.runId, entityIds: row.entityIds, name: row.flowline, other: '' });
    this.close();
  }

  /** Descarga la tabla como libro de Excel, con las filas en el orden en que se ven. */
  protected exportExcel(): void {
    const rows = this.rows();
    if (rows.length === 0) return;
    const xlsx = buildXlsx({
      name: 'Líneas de flujo',
      header: this.columns().map((c) => c.label),
      rows: rows.map((r) => [r.segment, r.flowline, r.well]),
    });
    const url = URL.createObjectURL(new Blob([xlsx.buffer as ArrayBuffer], { type: XLSX_MIME }));
    const link = this.document.createElement('a');
    link.href = url;
    const drawing = this.fileName().replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
    link.download = `lineas-de-flujo${drawing ? '-' + drawing : ''}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Un clic fuera del contenido cae sobre el propio <dialog> (su fondo): cierra. Fuera del selector, lo pliega. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
      return;
    }
    const picker = this.picker().nativeElement;
    if (picker.open && !picker.contains(event.target as Node)) picker.open = false;
  }
}
