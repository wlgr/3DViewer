import { DOCUMENT } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom, forkJoin } from 'rxjs';
import {
  ComponentDto,
  DrawingScene,
  FigureAssignment,
  LayerRole,
  LinetypeRole,
  LineLabelTags,
  OMIT_FIGURE,
  OUTLINE_FIGURE,
} from '../../core/models/drawing.models';
import { DrawingApiService, describeHttpError } from '../../core/services/drawing-api.service';
import { DrawingSessionService } from '../../core/services/drawing-session.service';
import { FigureCatalogService } from '../../core/services/figure-catalog.service';
import { OutlineSvg } from '../../shared/ui/outline-svg';
import {
  assignedGroupCount,
  figureOf,
  sameAssignment,
  withGroupFigure,
  withLayerRole,
  withLinetypeRole,
  closedGroupsOf,
  withClosedGroup,
  withLineLabelTag,
  withDefaultLineLabelTags,
  lineLabelTagsOf,
  withOverride,
  withImported,
  withOverrides,
  withoutGroupOverrides,
  withoutUnknownFigures,
  withSuggestedFigures,
} from './assignment-state';
import { FigurePicker } from './figure-picker';
import { GroupList } from './group-list';
import { LayerRoles } from './layer-roles';
import { LinetypeRoles } from './linetype-roles';
import { LineLabelTagsPanel } from './line-label-tags';
import { PlanPreview } from './plan-preview';

/** Resumen de una configuración cargada desde archivo. */
interface ImportReport {
  sourceFileName: string | null;
  sameDrawing: boolean;
  groups: number;
  overrides: number;
  layerRoles: number;
  discardedGroups: string[];
  discardedOverrides: string[];
  discardedLayerRoles: string[];
  discardedLineLabels: boolean;
  unknownFigures: number;
  hasIssues: boolean;
}

@Component({
  selector: 'app-assign-page',
  imports: [GroupList, FigurePicker, PlanPreview, LayerRoles, LinetypeRoles, LineLabelTagsPanel, OutlineSvg, RouterLink],
  templateUrl: './assign-page.html',
  styleUrl: './assign-page.scss',
})
export class AssignPage {
  /** Parámetro de ruta. */
  readonly id = input.required<string>();
  /** Query param opcional: componente a enfocar (viene de "Cambiar figura" en la vista 3D). */
  readonly focus = input<string | undefined>();

  private readonly api = inject(DrawingApiService);
  private readonly session = inject(DrawingSessionService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  protected readonly catalog = inject(FigureCatalogService);

  protected readonly scene = signal<DrawingScene | null>(null);
  protected readonly assignment = signal<FigureAssignment | null>(null);
  private readonly saved = signal<FigureAssignment | null>(null);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  /** Descargando o cargando un archivo de configuración. */
  protected readonly transferring = signal(false);
  protected readonly importReport = signal<ImportReport | null>(null);

  protected readonly selectedGroupKey = signal<string | null>(null);
  /** Elementos marcados del grupo: la figura elegida se les asigna como excepción. Vacío = se asigna al grupo. */
  protected readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  /** Último elemento marcado, para seleccionar un rango con Mayús. */
  private lastToggledId: string | null = null;

  protected readonly groups = computed(() => this.scene()?.groups ?? []);
  protected readonly selectedGroup = computed(() => this.groups().find((g) => g.key === this.selectedGroupKey()) ?? null);
  private readonly componentById = computed(() => new Map((this.scene()?.components ?? []).map((c) => [c.id, c])));
  protected readonly groupComponents = computed<ComponentDto[]>(() => {
    const byId = this.componentById();
    return (this.selectedGroup()?.componentIds ?? []).map((id) => byId.get(id)).filter((c): c is ComponentDto => !!c);
  });
  protected readonly selectedComponents = computed(() => this.groupComponents().filter((c) => this.selectedIds().has(c.id)));
  protected readonly selectedIdList = computed(() => [...this.selectedIds()]);
  protected readonly allSelected = computed(() => {
    const total = this.groupComponents().length;
    return total > 0 && this.selectedComponents().length === total;
  });
  protected readonly someSelected = computed(() => this.selectedComponents().length > 0 && !this.allSelected());
  protected readonly groupOverrides = computed(() => {
    const overrides = this.assignment()?.overrides ?? {};
    return this.groupComponents().filter((c) => overrides[c.id] !== undefined).length;
  });
  protected readonly selectedOverrides = computed(() => {
    const overrides = this.assignment()?.overrides ?? {};
    return this.selectedComponents().filter((c) => overrides[c.id] !== undefined).length;
  });

  protected readonly assignedCount = computed(() => {
    const a = this.assignment();
    return a ? assignedGroupCount(this.groups(), a) : 0;
  });
  protected readonly dirty = computed(() => !sameAssignment(this.assignment(), this.saved()));

  /**
   * Figura resaltada en el catálogo: con elementos marcados, la que comparten (ninguna si son distintas);
   * sin marcar, la del grupo.
   */
  protected readonly currentFigure = computed(() => {
    const a = this.assignment();
    const group = this.selectedGroup();
    if (!a || !group) return null;
    const selected = this.selectedComponents();
    if (selected.length === 0) return a.groups[group.key] ?? null;
    const figures = new Set(selected.map((c) => figureOf(c, a)));
    return figures.size === 1 ? [...figures][0] : null;
  });

  protected readonly figureLabel = computed(() => {
    this.catalog.figures(); // relee las etiquetas cuando llega el catálogo
    return (figureId: string | undefined | null) => this.describeFigure(figureId);
  });

  constructor() {
    void this.catalog.load().then(() => this.catalog.ensureThumbnails()).catch(() => this.error.set('No se pudo cargar el catálogo de figuras.'));

    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const cached = this.session.cached(id);
      const fetched = cached ? null : await firstValueFrom(forkJoin({ scene: this.api.getScene(id), assignment: this.api.getAssignments(id) }));
      // Las figuras propuestas (p. ej. los nodos) quedan como cambio pendiente frente a lo guardado
      const data = cached ?? { scene: fetched!.scene, assignment: withSuggestedFigures(fetched!.scene, fetched!.assignment) };
      this.session.open(id, data.scene, data.assignment);
      this.scene.set(data.scene);
      this.assignment.set(data.assignment);
      this.saved.set(fetched?.assignment ?? null);
      if (cached) {
        // Lo que hay en memoria puede no estar guardado: se compara con el servidor
        void firstValueFrom(this.api.getAssignments(id)).then((server) => this.saved.set(server)).catch(() => undefined);
      }
      this.selectInitial(data.scene);
    } catch (error) {
      this.error.set(describeHttpError(error));
    } finally {
      this.loading.set(false);
    }
  }

  private selectInitial(scene: DrawingScene): void {
    const focus = this.focus();
    const focused = focus ? scene.components.find((c) => c.id === focus) : undefined;
    if (focused) {
      this.selectedGroupKey.set(focused.groupKey);
      this.selectedIds.set(new Set([focused.id]));
      this.lastToggledId = focused.id;
    } else {
      this.selectGroup(scene.groups[0]?.key ?? null);
    }
  }

  protected selectGroup(key: string | null): void {
    this.selectedGroupKey.set(key);
    this.clearSelection();
  }

  protected clearSelection(): void {
    this.selectedIds.set(new Set());
    this.lastToggledId = null;
  }

  /** Marca o desmarca un elemento; con Mayús, todo el rango desde el último marcado toma ese mismo estado. */
  protected toggleComponent(id: string, event: MouseEvent): void {
    const next = new Set(this.selectedIds());
    const select = !next.has(id);
    const order = this.groupComponents().map((c) => c.id);
    const from = this.lastToggledId ? order.indexOf(this.lastToggledId) : -1;
    const to = order.indexOf(id);
    const range = event.shiftKey && from >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
    range.forEach((rangeId) => (select ? next.add(rangeId) : next.delete(rangeId)));
    this.selectedIds.set(next);
    this.lastToggledId = id;
  }

  protected toggleAll(select: boolean): void {
    this.selectedIds.set(select ? new Set(this.groupComponents().map((c) => c.id)) : new Set());
    this.lastToggledId = null;
  }

  protected pickFigure(figureId: string): void {
    const group = this.selectedGroup();
    const current = this.assignment();
    if (!group || !current) return;
    const selected = this.selectedComponents();
    if (selected.length > 0) {
      // Excepción para los marcados; la selección se conserva por si se quiere corregir la figura
      this.update(withOverrides(current, selected, figureId));
      this.flash(`Figura asignada a ${selected.length} ${selected.length === 1 ? 'elemento' : 'elementos'}.`);
      return;
    }
    this.update(withGroupFigure(current, group.key, figureId));
    this.selectNextPending(group.key);
  }

  protected clearSelectedOverrides(): void {
    const current = this.assignment();
    if (current) this.update(withOverrides(current, this.selectedComponents(), null));
  }

  protected clearGroupOverrides(): void {
    const group = this.selectedGroup();
    const current = this.assignment();
    if (group && current) this.update(withoutGroupOverrides(current, group));
  }

  protected clearGroupFigure(): void {
    const group = this.selectedGroup();
    const current = this.assignment();
    if (group && current) this.update(withGroupFigure(current, group.key, null));
  }

  /** El grupo seleccionado tiene figura de válvula: puede marcarse como cerrada. */
  protected readonly isValveGroup = computed(() => {
    const group = this.selectedGroup();
    return !!group && /^valvula/i.test(this.assignment()?.groups[group.key] ?? '');
  });
  /** El grupo seleccionado está marcado (o sugerido por su nombre) como válvula cerrada. */
  protected readonly selectedGroupClosed = computed(() => {
    const group = this.selectedGroup();
    const current = this.assignment();
    return !!group && !!current && closedGroupsOf(this.groups(), current).includes(group.key);
  });

  protected setGroupClosed(closed: boolean): void {
    const group = this.selectedGroup();
    const current = this.assignment();
    if (group && current) this.update(withClosedGroup(this.groups(), current, group.key, closed));
  }

  protected clearOverride(component: ComponentDto): void {
    const current = this.assignment();
    if (current) this.update(withOverride(current, component, null));
  }

  /** Atributos de rótulo en uso (los elegidos o los de por defecto). */
  protected readonly lineLabelTags = computed(() => lineLabelTagsOf(this.assignment() ?? { lineLabels: null }));

  protected setLineLabelTag(change: { kind: keyof LineLabelTags; tag: string; on: boolean }): void {
    const current = this.assignment();
    if (current) this.update(withLineLabelTag(current, change.kind, change.tag, change.on));
  }

  protected resetLineLabelTags(): void {
    const current = this.assignment();
    if (current) this.update(withDefaultLineLabelTags(current));
  }

  protected setLayerRole(change: { layer: string; role: LayerRole }): void {
    const current = this.assignment();
    if (current) this.update(withLayerRole(current, change.layer, change.role));
  }

  protected setLinetypeRole(change: { linetype: string; role: LinetypeRole }): void {
    const current = this.assignment();
    if (current) this.update(withLinetypeRole(current, change.linetype, change.role));
  }

  protected figureOfComponent(component: ComponentDto): string | null {
    const a = this.assignment();
    return a ? figureOf(component, a) : null;
  }

  protected isOverride(component: ComponentDto): boolean {
    return this.assignment()?.overrides[component.id] !== undefined;
  }

  protected async save(): Promise<boolean> {
    const id = this.id();
    const current = this.assignment();
    const scene = this.scene();
    if (!current || !scene) return false;
    this.saving.set(true);
    this.error.set(null);
    try {
      const stored = await firstValueFrom(this.api.saveAssignments(id, current));
      this.assignment.set(stored);
      this.saved.set(stored);
      this.session.open(id, scene, stored);
      this.flash('Asignación guardada.');
      return true;
    } catch (error) {
      this.error.set(describeHttpError(error));
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /** Descarga la asignación como .json; si hay cambios sin guardar, primero los guarda (se exporta lo guardado). */
  protected async downloadConfig(): Promise<void> {
    const scene = this.scene();
    if (!scene) return;
    if (this.dirty() && !(await this.save())) return;
    this.transferring.set(true);
    this.error.set(null);
    try {
      const blob = await firstValueFrom(this.api.exportAssignments(this.id()));
      const baseName = scene.source.fileName.replace(/\.[^.]+$/, '') || 'dibujo';
      const url = URL.createObjectURL(blob);
      const link = this.document.createElement('a');
      link.href = url;
      link.download = `${baseName}.asignacion.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) {
      this.error.set(describeHttpError(error));
    } finally {
      this.transferring.set(false);
    }
  }

  /** Aplica un .json descargado antes: el backend filtra lo que existe en este dibujo y aquí se combina con lo actual. */
  protected async importConfig(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = ''; // permite volver a elegir el mismo archivo
    const scene = this.scene();
    const current = this.assignment();
    if (!file || !scene || !current) return;

    this.transferring.set(true);
    this.error.set(null);
    this.importReport.set(null);
    try {
      let content: unknown;
      try {
        content = JSON.parse(await file.text());
      } catch {
        this.error.set(`«${file.name}» no es un archivo JSON válido.`);
        return;
      }
      const result = await firstValueFrom(this.api.importAssignments(this.id(), content));
      const known = new Set((await this.catalog.load()).map((f) => f.id));
      const { assignment: imported, removed } = withoutUnknownFigures(result.assignment, known);
      this.update(withImported(current, imported, scene.components));
      // Los tipos de línea que no existen en este dibujo se informan junto con las capas
      const discardedRoles = [...result.discardedLayerRoles, ...(result.discardedLinetypeRoles ?? []).map((entry) => `tipo de línea ${entry}`)];
      this.importReport.set({
        sourceFileName: result.sourceFileName,
        sameDrawing: result.sameDrawing,
        groups: Object.keys(imported.groups).length,
        overrides: Object.keys(imported.overrides).length,
        layerRoles: Object.keys(imported.layerRoles).length,
        discardedGroups: result.discardedGroups,
        discardedOverrides: result.discardedOverrides,
        discardedLayerRoles: discardedRoles,
        discardedLineLabels: !!result.discardedLineLabels,
        unknownFigures: removed,
        hasIssues:
          !result.sameDrawing ||
          removed > 0 ||
          !!result.discardedLineLabels ||
          result.discardedGroups.length + result.discardedOverrides.length + discardedRoles.length > 0,
      });
    } catch (error) {
      this.error.set(describeHttpError(error));
    } finally {
      this.transferring.set(false);
    }
  }

  protected async view3d(): Promise<void> {
    if (this.dirty() && !(await this.save())) return;
    void this.router.navigate(['/drawings', this.id(), 'view']);
  }

  private update(next: FigureAssignment): void {
    this.assignment.set(next);
    const scene = this.scene();
    if (scene) this.session.open(this.id(), scene, next);
  }

  /** Tras asignar un grupo, pasa al siguiente sin figura para agilizar la asignación. */
  private selectNextPending(fromKey: string): void {
    const groups = this.groups();
    const assigned = this.assignment()?.groups ?? {};
    const start = groups.findIndex((g) => g.key === fromKey);
    const next = [...groups.slice(start + 1), ...groups.slice(0, start)].find((g) => assigned[g.key] === undefined);
    if (next) this.selectGroup(next.key);
  }

  private describeFigure(figureId: string | undefined | null): string {
    if (!figureId) return 'Sin figura';
    if (figureId === OUTLINE_FIGURE) return 'Silueta 2D';
    if (figureId === OMIT_FIGURE) return 'Omitido';
    return this.catalog.label(figureId);
  }

  private flash(message: string): void {
    this.notice.set(message);
    setTimeout(() => this.notice.set(null), 2500);
  }
}
