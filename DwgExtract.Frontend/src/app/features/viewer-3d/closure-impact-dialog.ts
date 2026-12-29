import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { buildXlsx, XLSX_MIME } from '../../shared/export/xlsx';
import type { NodePipe } from './dwg-process-nodes';
import { CLOSURE_COLORS, ClosurePipe, ClosureReport, closureReportRows } from './valve-closure';

let nextId = 0;

/**
 * Detalle de la simulación de cierre de válvulas, en un <dialog> modal nativo: las válvulas cerradas (se pueden reabrir),
 * los pozos que quedan sin salida con su línea de flujo, las tuberías que quedan sin flujo y las salidas que dejan de
 * recibir. Cada elemento se puede ver en 3D y el reporte se exporta a Excel.
 */
@Component({
  selector: 'app-closure-impact-dialog',
  template: `
    <dialog #dialog class="dialog" [attr.aria-labelledby]="titleId" (close)="closed.emit()" (click)="onBackdrop($event)">
      <header class="head">
        <div>
          <h2 [id]="titleId">Impacto del cierre de válvulas</h2>
          <p class="muted small">Lo que cambia respecto del plano al cerrar las válvulas elegidas. Si un pozo tiene otro camino hacia una salida, no queda aislado.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-primary btn-sm" (click)="exportExcel()">Exportar a Excel</button>
          <button type="button" class="btn btn-sm" aria-label="Cerrar" (click)="close()">✕</button>
        </div>
      </header>

      <div class="body">
        <section [attr.aria-labelledby]="titleId + '-valves'">
          <h3 [id]="titleId + '-valves'"><span class="swatch" [style.background]="colors.valve" aria-hidden="true"></span>Válvulas cerradas ({{ report().valves.length }})</h3>
          <ul class="items">
            @for (valve of report().valves; track valve.id) {
              <li>
                <span>{{ valve.name }}</span>
                <span class="actions">
                  <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D la válvula ' + valve.name" (click)="pickEquipment(valve.id)">Ver en 3D</button>
                  <button type="button" class="btn btn-sm" [attr.aria-label]="'Reabrir la válvula ' + valve.name" (click)="valveReopened.emit(valve.id)">Reabrir</button>
                </span>
              </li>
            }
          </ul>
        </section>

        <section [attr.aria-labelledby]="titleId + '-wells'">
          <h3 [id]="titleId + '-wells'"><span class="swatch" [style.background]="colors.well" aria-hidden="true"></span>Pozos que quedan sin salida ({{ report().wells.length }})</h3>
          @if (report().wells.length > 0) {
            <table>
              <thead>
                <tr>
                  <th scope="col">Pozo</th>
                  <th scope="col">Línea de flujo</th>
                  <th scope="col"><span class="visually-hidden">Acciones</span></th>
                </tr>
              </thead>
              <tbody>
                @for (well of report().wells; track well.id) {
                  <tr>
                    <td>{{ well.name }}</td>
                    <td>{{ well.flowline?.name ?? '—' }}</td>
                    <td class="action">
                      <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D el pozo ' + well.name" (click)="pickEquipment(well.id)">Ver en 3D</button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="muted small">Ningún pozo queda aislado: todos conservan alguna ruta hacia una salida.</p>
          }
        </section>

        <section [attr.aria-labelledby]="titleId + '-pipes'">
          <h3 [id]="titleId + '-pipes'"><span class="swatch" [style.background]="colors.pipe" aria-hidden="true"></span>Tuberías que quedan sin flujo ({{ report().pipes.length }})</h3>
          @if (report().pipes.length > 0) {
            <ul class="items">
              @for (pipe of report().pipes; track pipe.runId) {
                <li>
                  <span>{{ pipe.name }}</span>
                  <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D la tubería ' + pipe.name" (click)="pickPipe(pipe)">Ver en 3D</button>
                </li>
              }
            </ul>
          } @else {
            <p class="muted small">Ninguna tubería deja de llevar flujo.</p>
          }
        </section>

        @if (report().outlets.length > 0) {
          <section [attr.aria-labelledby]="titleId + '-outlets'">
            <h3 [id]="titleId + '-outlets'">Salidas que dejan de recibir ({{ report().outlets.length }})</h3>
            <ul class="items">
              @for (outlet of report().outlets; track outlet.id) {
                <li>
                  <span>{{ outlet.name }}</span>
                  <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D ' + outlet.name" (click)="pickEquipment(outlet.id)">Ver en 3D</button>
                </li>
              }
            </ul>
          </section>
        }
      </div>
    </dialog>
  `,
  styles: `
    .dialog { width: min(820px, 94vw); max-height: 88vh; padding: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); box-shadow: 0 12px 32px rgb(16 24 40 / 22%); }
    .dialog[open] { display: flex; flex-direction: column; }
    .dialog::backdrop { background: rgb(15 23 42 / 35%); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1rem 1.25rem 0.75rem; border-bottom: 1px solid var(--border); }
    .head-actions { display: flex; gap: 0.5rem; flex-shrink: 0; }
    h2 { margin: 0; font-size: 1.15rem; }
    .head p { margin: 0.2rem 0 0; }
    .small { font-size: 0.85rem; }
    .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0.25rem 1.25rem 1.25rem; }
    section { margin-top: 1rem; }
    h3 { display: flex; align-items: center; gap: 0.45rem; margin: 0 0 0.4rem; font-size: 1rem; }
    .swatch { width: 0.75rem; height: 0.75rem; border-radius: 50%; flex-shrink: 0; }
    .items { list-style: none; margin: 0; padding: 0; }
    .items li { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.35rem 0.5rem; border-bottom: 1px solid var(--border); font-size: 0.9rem; word-break: break-word; }
    .actions { display: flex; gap: 0.4rem; flex-shrink: 0; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; color: var(--text-muted); font-weight: 600; font-size: 0.85rem; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); }
    td { padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); word-break: break-word; vertical-align: middle; font-size: 0.9rem; }
    .action { text-align: right; white-space: nowrap; }
  `,
})
export class ClosureImpactDialog {
  readonly report = input.required<ClosureReport>();
  /** Nombre del dibujo, para el del archivo exportado. */
  readonly fileName = input('');
  readonly closed = output<void>();
  /** Tubería elegida para verla (seleccionarla) en la vista 3D. */
  readonly pipePicked = output<NodePipe>();
  /** Equipo (válvula, pozo o salida) elegido para verlo en la vista 3D. */
  readonly equipmentPicked = output<string>();
  /** Válvula que se reabre desde el detalle. */
  readonly valveReopened = output<string>();

  protected readonly titleId = `closure-impact-title-${nextId++}`;
  protected readonly colors = CLOSURE_COLORS;
  private readonly document = inject(DOCUMENT);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  close(): void {
    this.dialog().nativeElement.close(); // dispara (close) → closed
  }

  protected pickPipe(pipe: ClosurePipe): void {
    this.pipePicked.emit({ ...pipe, other: '' });
    this.close();
  }

  protected pickEquipment(id: string): void {
    this.equipmentPicked.emit(id);
    this.close();
  }

  /** Descarga el reporte como libro de Excel: una fila por válvula, pozo, tubería y salida. */
  protected exportExcel(): void {
    const xlsx = buildXlsx({ name: 'Cierre de válvulas', header: ['Tipo', 'Nombre', 'Línea de flujo'], rows: closureReportRows(this.report()) });
    const url = URL.createObjectURL(new Blob([xlsx.buffer as ArrayBuffer], { type: XLSX_MIME }));
    const link = this.document.createElement('a');
    link.href = url;
    const drawing = this.fileName().replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
    link.download = `cierre-de-valvulas${drawing ? '-' + drawing : ''}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Un clic fuera del contenido cae sobre el propio <dialog> (su fondo): cierra. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }
}
