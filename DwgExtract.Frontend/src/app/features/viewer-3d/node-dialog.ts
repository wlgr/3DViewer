import { DOCUMENT } from '@angular/common';
import { Component, ElementRef, afterNextRender, computed, inject, input, output, viewChild } from '@angular/core';
import type { FlowlineTableRow, NodeDetails, NodePipe, TraceSide } from './dwg-process-nodes';

/** Tabla de líneas de flujo como CSV: separado por ";" (Excel en español), con comillas donde hace falta. */
export function flowlinesCsv(rows: readonly Pick<FlowlineTableRow, 'segment' | 'flowline' | 'well'>[]): string {
  const cell = (value: string) => (/[";\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [['Segmento', 'Línea de flujo', 'Pozo'], ...rows.map((r) => [r.segment, r.flowline, r.well])].map((line) => line.map(cell).join(';')).join('\r\n');
}

let nextId = 0;
/** Colores del resaltado: naranja aguas arriba, verde aguas abajo. */
const UPSTREAM_COLOR = '#f97316';
const DOWNSTREAM_COLOR = '#16a34a';

/**
 * Ficha de un nodo del P&ID en un <dialog> modal nativo (foco atrapado, Esc y clic en el fondo cierran): su nombre y
 * las tuberías que terminan en él, cada una con lo que hay en su otro extremo. "Ver en 3D" selecciona esa tubería.
 */
@Component({
  selector: 'app-node-dialog',
  template: `
    <dialog #dialog class="dialog" [attr.aria-labelledby]="titleId" (close)="closed.emit()" (click)="onBackdrop($event)">
      <header class="head">
        <div>
          <h2 [id]="titleId">Nodo {{ node().name }}</h2>
          <p class="muted small">
            {{ node().pipes.length }} {{ node().pipes.length === 1 ? 'tubería' : 'tuberías' }} · cada tramo entre nodos es una tubería distinta
          </p>
        </div>
        <button type="button" class="btn btn-sm close" aria-label="Cerrar" (click)="close()">✕</button>
      </header>

      <div class="body">
        @if (node().pipes.length > 0) {
          <table>
            <caption class="visually-hidden">Tuberías del nodo {{ node().name }}</caption>
            <thead>
              <tr>
                <th scope="col">Tubería</th>
                <th scope="col">Otro extremo</th>
                <th scope="col"><span class="visually-hidden">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @for (pipe of node().pipes; track pipe.runId) {
                <tr>
                  <td>{{ pipe.name }}</td>
                  <td>{{ pipe.other }}</td>
                  <td class="action">
                    <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D ' + pipe.name + ', hacia ' + pipe.other" (click)="pick(pipe)">Ver en 3D</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted">Ninguna tubería llega a este nodo.</p>
        }

        @for (side of sides(); track side.key) {
          <section class="trace" [attr.aria-labelledby]="titleId + '-' + side.key">
            <div class="trace-head">
              <h3 [id]="titleId + '-' + side.key">{{ side.title }}</h3>
              @if (side.data.pipes.length > 0) {
                <button type="button" class="btn btn-sm" (click)="highlightSide(side.key)">Resaltar {{ side.title.toLowerCase() }}</button>
              }
            </div>
            @if (side.data.pipes.length === 0) {
              <p class="muted small">Nada con sentido conocido.</p>
            } @else {
              <p class="small">
                {{ side.data.pipes.length }} {{ side.data.pipes.length === 1 ? 'tubería' : 'tuberías' }} ·
                {{ side.data.wells.length }} {{ side.data.wells.length === 1 ? 'pozo' : 'pozos' }} ·
                {{ side.data.nodes.length }} {{ side.data.nodes.length === 1 ? 'nodo' : 'nodos' }} ·
                {{ side.data.equipment.length }} otros equipos
              </p>
              <dl>
                @if (side.data.ends.length > 0) {
                  <div><dt>{{ side.key === 'up' ? 'Otros orígenes' : 'Llega a' }}</dt><dd>{{ side.data.ends.join(' · ') }}</dd></div>
                }
                @if (side.data.wells.length > 0) {
                  <div><dt>Pozos</dt><dd>{{ side.data.wells.join(' · ') }}</dd></div>
                }
                @if (side.data.nodes.length > 0) {
                  <div><dt>Nodos</dt><dd>{{ side.data.nodes.join(' · ') }}</dd></div>
                }
                @if (side.data.equipment.length > 0) {
                  <div><dt>Otros equipos</dt><dd>{{ side.data.equipment.join(' · ') }}</dd></div>
                }
              </dl>
              <details>
                <summary>Tuberías ({{ side.data.pipes.length }})</summary>
                <ul class="pipes">
                  @for (pipe of side.data.pipes; track pipe.runId) {
                    <li>
                      <span>{{ pipe.name }}</span>
                      <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D ' + pipe.name" (click)="pickTraced(pipe)">Ver en 3D</button>
                    </li>
                  }
                </ul>
              </details>
            }
            @if (side.data.flowlines?.length) {
              <div class="trace-head flowlines-head">
                <h4 [id]="titleId + '-flowlines'">Líneas de flujo aguas arriba ({{ side.data.flowlines!.length }})</h4>
                <button type="button" class="btn btn-sm" (click)="downloadFlowlines(side.data.flowlines!)">Descargar CSV</button>
              </div>
              <table [attr.aria-labelledby]="titleId + '-flowlines'">
                <thead>
                  <tr>
                    <th scope="col">Segmento</th>
                    <th scope="col">Línea de flujo</th>
                    <th scope="col">Pozo</th>
                    <th scope="col"><span class="visually-hidden">Acciones</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of side.data.flowlines; track row.runId) {
                    <tr>
                      <td>{{ row.segment }}</td>
                      <td>{{ row.flowline }}</td>
                      <td>{{ row.well }}</td>
                      <td class="action">
                        <button type="button" class="btn btn-sm" [attr.aria-label]="'Ver en 3D la línea de flujo ' + row.flowline" (click)="pickFlowline(row)">Ver en 3D</button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            }
            @if (side.data.unknownBorder > 0) {
              <p class="muted small">
                {{ side.data.unknownBorder }} {{ side.data.unknownBorder === 1 ? 'tubería sin sentido conocido' : 'tuberías sin sentido conocido' }} en el
                borde: más allá puede haber más.
              </p>
            }
          </section>
        }
      </div>
    </dialog>
  `,
  styles: `
    .dialog { width: min(720px, 94vw); max-height: 85vh; padding: 0; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); color: var(--text); box-shadow: 0 12px 32px rgb(16 24 40 / 22%); }
    .dialog::backdrop { background: rgb(15 23 42 / 35%); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; padding: 1rem 1.25rem 0.5rem; }
    h2 { margin: 0; font-size: 1.15rem; word-break: break-word; }
    .head p { margin: 0.2rem 0 0; }
    .body { padding: 0.5rem 1.25rem 1.25rem; overflow-y: auto; max-height: calc(85vh - 6rem); }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; color: var(--text-muted); font-weight: 600; font-size: 0.85rem; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); }
    td { padding: 0.45rem 0.5rem; border-bottom: 1px solid var(--border); word-break: break-word; vertical-align: middle; }
    .action { text-align: right; white-space: nowrap; }
    .trace { margin-top: 1.25rem; }
    .trace-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
    h3 { margin: 0; font-size: 1rem; }
    dl { margin: 0.5rem 0; }
    dl div { display: grid; grid-template-columns: 8rem 1fr; gap: 0.5rem; padding: 0.2rem 0; }
    dt { color: var(--text-muted); font-size: 0.85rem; }
    dd { margin: 0; word-break: break-word; font-size: 0.9rem; }
    .flowlines-head { margin-top: 0.75rem; }
    h4 { margin: 0; font-size: 0.95rem; }
    .pipes { list-style: none; margin: 0.4rem 0 0; padding: 0; }
    .pipes li { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.3rem 0; border-bottom: 1px solid var(--border); }
  `,
})
export class NodeDialog {
  readonly node = input.required<NodeDetails>();
  readonly closed = output<void>();
  /** La tubería elegida para verla (seleccionarla) en la vista 3D. */
  readonly pipePicked = output<NodePipe>();
  /** Resaltar en 3D lo que hay aguas arriba o aguas abajo del nodo. */
  readonly highlight = output<{ label: string; side: TraceSide; color: string }>();

  protected readonly titleId = `node-dialog-title-${nextId++}`;
  private readonly document = inject(DOCUMENT);
  protected readonly sides = computed(() => {
    const node = this.node();
    return [
      ...(node.upstream ? [{ key: 'up' as const, title: 'Aguas arriba', data: node.upstream }] : []),
      ...(node.downstream ? [{ key: 'down' as const, title: 'Aguas abajo', data: node.downstream }] : []),
    ];
  });
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  close(): void {
    this.dialog().nativeElement.close(); // dispara (close) → closed
  }

  protected pick(pipe: NodePipe): void {
    this.pipePicked.emit(pipe);
    this.close();
  }

  /** Una tubería de la lista de aguas arriba/abajo: se selecciona como una tubería del nodo. */
  protected pickTraced(pipe: TraceSide['pipes'][number]): void {
    this.pick({ ...pipe, other: '' });
  }

  protected pickFlowline(row: FlowlineTableRow): void {
    this.pick({ runId: row.runId, entityIds: row.entityIds, name: row.flowline, other: '' });
  }

  /** Descarga la tabla de líneas de flujo como CSV (con BOM, para que Excel lea bien los acentos). */
  protected downloadFlowlines(rows: readonly FlowlineTableRow[]): void {
    const csv = flowlinesCsv(rows);
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = this.document.createElement('a');
    link.href = url;
    link.download = `lineas-de-flujo-nodo-${this.node().name.replace(/[^\w.-]+/g, '_')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  /** Cierra la ficha y tiñe en 3D lo de ese lado (naranja aguas arriba, verde aguas abajo). */
  protected highlightSide(key: 'up' | 'down'): void {
    const side = key === 'up' ? this.node().upstream : this.node().downstream;
    if (!side) return;
    this.highlight.emit({
      label: `${key === 'up' ? 'Aguas arriba' : 'Aguas abajo'} del Nodo ${this.node().name}`,
      side,
      color: key === 'up' ? UPSTREAM_COLOR : DOWNSTREAM_COLOR,
    });
    this.close();
  }

  /** Un clic fuera del contenido cae sobre el propio <dialog> (su fondo): cierra. */
  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }
}
