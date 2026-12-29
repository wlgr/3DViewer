import { Component, input, output } from '@angular/core';
import { LinetypeInfo, LinetypeRole } from '../../core/models/drawing.models';

/**
 * Si las líneas de cada tipo de línea pueden ser tubería (según su capa) o se dibujan siempre como trazo plano. Las
 * punteadas empiezan como trazo plano: en un P&ID suelen ser líneas inactivas, proyectadas o referencias.
 */
@Component({
  selector: 'app-linetype-roles',
  template: `
    <p class="muted hint">
      Marque los tipos de línea que pueden ser tubería (según el rol de su capa). Los no marcados se dibujan como trazo
      plano, salvo las líneas que tienen su propio rótulo de línea en el plano (p. ej. LF-LY-201-3"): esas siguen siendo
      tubería. Las líneas continuas siempre siguen a su capa.
    </p>
    @if (linetypes().length === 0) {
      <p class="muted">Todas las líneas del dibujo son continuas.</p>
    } @else {
      <table>
        <thead>
          <tr><th scope="col">Tipo de línea</th><th scope="col">Líneas</th><th scope="col">Puede ser tubería</th></tr>
        </thead>
        <tbody>
          @for (t of linetypes(); track t.name) {
            <tr>
              <th scope="row">
                {{ t.name }}
                @if (t.dashed) {
                  <span class="tag">punteada</span>
                }
                @if (t.description) {
                  <span class="muted description">{{ t.description }}</span>
                }
              </th>
              <td>{{ t.lineCount }}</td>
              <td>
                <input
                  type="checkbox"
                  [attr.aria-label]="'Las líneas ' + t.name + ' pueden ser tubería'"
                  [checked]="(roles()[t.name] ?? t.suggestedRole) === 'pipe'"
                  (change)="changed.emit({ linetype: t.name, role: $any($event.target).checked ? 'pipe' : 'line' })"
                />
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    .hint { margin: 0 0 0.5rem; font-size: 0.85rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
    th, td { padding: 0.25rem 0.4rem; text-align: left; border-bottom: 1px solid var(--border); }
    th[scope='row'] { font-weight: 500; overflow-wrap: anywhere; }
    .tag { margin-left: 0.4rem; font-size: 0.75rem; font-weight: 400; padding: 0 0.35rem; border: 1px solid var(--border); border-radius: 999px; }
    .description { display: block; font-size: 0.75rem; font-weight: 400; }
  `,
})
export class LinetypeRoles {
  readonly linetypes = input.required<LinetypeInfo[]>();
  readonly roles = input.required<Record<string, LinetypeRole>>();
  readonly changed = output<{ linetype: string; role: LinetypeRole }>();
}
