import { Component, computed, input, output } from '@angular/core';
import { LayerInfo, LayerRole } from '../../core/models/drawing.models';

const ROLES: { value: LayerRole; label: string }[] = [
  { value: 'pipe', label: 'Tubería' },
  { value: 'signal', label: 'Señal / instrumento' },
  { value: 'line', label: 'Línea' },
  { value: 'hidden', label: 'Oculta' },
];

/** Rol de las líneas y tuberías de cada capa: tuberías 3D, señales de instrumento, trazos sobre el suelo u ocultas. */
@Component({
  selector: 'app-layer-roles',
  template: `
    <p class="muted hint">
      Qué hacer con las líneas de cada capa: tubería 3D (usa las boquillas del equipo), señal de instrumento (tubo fino
      que llega a la superficie del equipo), trazo plano sobre el suelo u oculta.
    </p>
    @if (layers().length === 0) {
      <p class="muted">El dibujo no tiene líneas.</p>
    } @else {
      <table>
        <thead>
          <tr><th scope="col">Capa</th><th scope="col">Tuberías</th><th scope="col">Líneas</th><th scope="col">Rol</th></tr>
        </thead>
        <tbody>
          @for (layer of layers(); track layer.name) {
            <tr>
              <th scope="row">
                <span class="swatch" [style.background]="layer.color" aria-hidden="true"></span>{{ layer.name }}
              </th>
              <td>{{ layer.pipeCount ?? 0 }}</td>
              <td>{{ layer.lineCount }}</td>
              <td>
                <select class="input" [attr.aria-label]="'Rol de la capa ' + layer.name" [value]="roles()[layer.name] ?? layer.suggestedRole" (change)="changed.emit({ layer: layer.name, role: $any($event.target).value })">
                  @for (r of roleOptions; track r.value) {
                    <option [value]="r.value" [selected]="(roles()[layer.name] ?? layer.suggestedRole) === r.value">{{ r.label }}</option>
                  }
                </select>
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
    .swatch { display: inline-block; width: 10px; height: 10px; border: 1px solid var(--border); border-radius: 2px; margin-right: 0.4rem; }
  `,
})
export class LayerRoles {
  readonly allLayers = input.required<LayerInfo[]>();
  readonly roles = input.required<Record<string, LayerRole>>();
  readonly changed = output<{ layer: string; role: LayerRole }>();

  protected readonly roleOptions = ROLES;
  protected readonly layers = computed(() => this.allLayers().filter((l) => l.lineCount > 0 || (l.pipeCount ?? 0) > 0));
}
