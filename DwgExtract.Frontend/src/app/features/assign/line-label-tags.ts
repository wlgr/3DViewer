import { Component, computed, input, output } from '@angular/core';
import { LineLabelTags, TextDto } from '../../core/models/drawing.models';
import { normalizeTag } from './assignment-state';

/** Un atributo de bloque del dibujo: en cuántos bloques aparece y un par de valores de ejemplo. */
interface AttributeStat {
  tag: string;
  key: string;
  blocks: number;
  samples: string[];
}

/**
 * Qué atributos de bloque rotulan las líneas: su nombre de segmento (p. ej. SEGMENT) y su diámetro (p. ej. DIAMETER).
 * Se listan todos los atributos con valor que tiene el dibujo; los marcados se usan para nombrar las tuberías 3D.
 */
@Component({
  selector: 'app-line-label-tags',
  template: `
    <p class="muted hint">
      Muchos planos rotulan cada línea con un bloque junto al tramo (o en el equipo del que sale) cuyos atributos dicen su
      segmento y su diámetro. Marque qué atributos son el nombre de la línea y cuáles su diámetro: la vista 3D los asigna
      a la tubería que pasa junto al rótulo. Un bloque con solo diámetro (p. ej. el tamaño de una válvula) no rotula.
    </p>
    <p class="small summary" aria-live="polite">
      {{ labelCount() }} {{ labelCount() === 1 ? 'rótulo de línea encontrado' : 'rótulos de línea encontrados' }}
      @if (custom()) {
        <button type="button" class="btn btn-sm" (click)="reset.emit()">Volver a los de por defecto</button>
      }
    </p>
    @if (stats().length === 0) {
      <p class="muted">El dibujo no tiene bloques con atributos.</p>
    } @else {
      <table>
        <caption class="visually-hidden">Atributos de bloque del dibujo</caption>
        <thead>
          <tr>
            <th scope="col">Atributo</th>
            <th scope="col">Bloques</th>
            <th scope="col">Ejemplo</th>
            <th scope="col">Nombre de línea</th>
            <th scope="col">Diámetro</th>
          </tr>
        </thead>
        <tbody>
          @for (stat of stats(); track stat.key) {
            <tr>
              <th scope="row">{{ stat.tag }}</th>
              <td>{{ stat.blocks }}</td>
              <td class="sample">{{ stat.samples.join(' · ') }}</td>
              <td>
                <input type="checkbox" [attr.aria-label]="stat.tag + ' es el nombre de la línea'" [checked]="nameKeys().has(stat.key)" (change)="toggle('name', stat.tag, $event)" />
              </td>
              <td>
                <input type="checkbox" [attr.aria-label]="stat.tag + ' es el diámetro de la línea'" [checked]="sizeKeys().has(stat.key)" (change)="toggle('size', stat.tag, $event)" />
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    .hint { margin: 0 0 0.5rem; font-size: 0.85rem; }
    .summary { display: flex; align-items: center; gap: 0.75rem; margin: 0 0 0.5rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { padding: 0.25rem 0.4rem; text-align: left; border-bottom: 1px solid var(--border); }
    th[scope='row'] { font-weight: 500; overflow-wrap: anywhere; }
    .sample { color: var(--text-muted); overflow-wrap: anywhere; }
  `,
})
export class LineLabelTagsPanel {
  readonly texts = input.required<readonly TextDto[]>();
  readonly tags = input.required<LineLabelTags>();
  /** Se eligieron atributos propios (no los de por defecto). */
  readonly custom = input(false);
  readonly changed = output<{ kind: keyof LineLabelTags; tag: string; on: boolean }>();
  readonly reset = output<void>();

  protected readonly nameKeys = computed(() => new Set(this.tags().name.map(normalizeTag)));
  protected readonly sizeKeys = computed(() => new Set(this.tags().size.map(normalizeTag)));

  /** Atributos con valor del dibujo, los más frecuentes primero. */
  protected readonly stats = computed<AttributeStat[]>(() => {
    const byKey = new Map<string, { tag: string; owners: Set<string>; samples: Set<string> }>();
    for (const text of this.texts()) {
      if (!text.ownerId || !text.attribute || !text.text.trim()) continue;
      const key = normalizeTag(text.attribute);
      const entry = byKey.get(key) ?? { tag: text.attribute, owners: new Set<string>(), samples: new Set<string>() };
      entry.owners.add(text.ownerId);
      if (entry.samples.size < 2) entry.samples.add(text.text.trim());
      byKey.set(key, entry);
    }
    return [...byKey.entries()]
      .map(([key, e]) => ({ tag: e.tag, key, blocks: e.owners.size, samples: [...e.samples] }))
      .sort((a, b) => b.blocks - a.blocks || a.tag.localeCompare(b.tag));
  });

  /** Bloques con un atributo de nombre de línea marcado: los rótulos que se usarán. */
  protected readonly labelCount = computed(() => {
    const names = this.nameKeys();
    return new Set(this.texts().filter((t) => t.ownerId && t.attribute && t.text.trim() && names.has(normalizeTag(t.attribute))).map((t) => t.ownerId)).size;
  });

  protected toggle(kind: keyof LineLabelTags, tag: string, event: Event): void {
    this.changed.emit({ kind, tag, on: (event.target as HTMLInputElement).checked });
  }
}
