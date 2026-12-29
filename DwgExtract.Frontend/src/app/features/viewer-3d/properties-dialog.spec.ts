import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PropertySheet } from '../../core/models/drawing.models';
import { PropertiesDialog } from './properties-dialog';

const pipe: PropertySheet = {
  name: '4"-100HC01',
  subtitle: 'Primary Line Segment · GasLine',
  kind: 'pipe',
  sections: [
    { title: 'General', items: [{ label: 'Handle', value: '698C' }], empty: [] },
    { title: 'Plant 3D', items: [{ label: 'Size', value: '4"' }], empty: ['Design Pressure', 'Design Temperature'] },
  ],
};
const other: PropertySheet = { name: '6"-100HC01', subtitle: null, kind: 'pipe', sections: [] };

describe('PropertiesDialog', () => {
  beforeAll(() => {
    // jsdom no implementa los métodos modales de <dialog>
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });

  async function render(sheets: PropertySheet[], extra = false) {
    await TestBed.configureTestingModule({ imports: [PropertiesDialog], providers: [provideRouter([])] }).compileComponents();
    const fixture = TestBed.createComponent(PropertiesDialog);
    fixture.componentRef.setInput('sheets', sheets);
    if (extra) fixture.componentRef.setInput('extras', [{ title: 'Vista 3D', items: [{ label: 'Figura 3D', value: 'Válvula' }], empty: [] }]);
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('muestra nombre, secciones y las propiedades sin valor plegadas', async () => {
    const { el } = await render([pipe]);
    const dialog = el.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    expect(el.querySelector('h2')?.textContent).toContain('4"-100HC01');
    expect(dialog.getAttribute('aria-labelledby')).toBe(el.querySelector('h2')?.id);
    expect([...el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['General', 'Plant 3D']);
    expect(el.querySelector('details summary')?.textContent).toContain('Sin valor (2)');
    expect(el.querySelector('[role=tablist]')).toBeNull();
  });

  it('inserta la sección de la vista 3D después de General', async () => {
    const { el } = await render([pipe], true);
    expect([...el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['General', 'Vista 3D', 'Plant 3D']);
  });

  it('con varias líneas muestra pestañas y cambia de ficha', async () => {
    const { fixture, el } = await render([pipe, other]);
    const tabs = el.querySelectorAll<HTMLButtonElement>('[role=tab]');
    expect(tabs.length).toBe(2);
    tabs[1].click();
    await fixture.whenStable();
    expect(el.querySelector('h2')?.textContent).toContain('6"-100HC01');
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  });

  it('cerrar avisa al padre', async () => {
    const { fixture, el } = await render([pipe]);
    let closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    el.querySelector<HTMLButtonElement>('button[aria-label=Cerrar]')!.click();
    expect(closed).toBe(1);
  });
});
