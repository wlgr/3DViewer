import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom, forkJoin } from 'rxjs';
import {
  DrawingScene,
  FigureAssignment,
  OMIT_FIGURE,
  OUTLINE_FIGURE,
  PropertySection,
  PropertySheet,
} from '../../core/models/drawing.models';
import { DrawingApiService, describeHttpError } from '../../core/services/drawing-api.service';
import { DrawingSessionService } from '../../core/services/drawing-session.service';
import { FigureCatalogService } from '../../core/services/figure-catalog.service';
import { closedGroupsOf, figureOf, lineLabelTagsOf, pipeCount, withSuggestedFigures } from '../assign/assignment-state';
import { withLineAttributes } from './line-attributes';
import { DwgViewer3d } from './dwg-viewer-3d';
// Solo el tipo: una importación de valor sacaría el visor (y three.js) del @defer
import type { ComponentConnectionInfo, PipeLineDetails, PipeLineSummary, ViewerClick } from './dwg-viewer-3d';
import type { NodeDetails, NodePipe, TraceSide } from './dwg-process-nodes';
import { nodeName } from './dwg-scene-adapter';
import { ClosureImpactDialog } from './closure-impact-dialog';
import { FlowlineTableDialog } from './flowline-table-dialog';
import type { FlowlineTableSource } from './flowline-table';
import { NodeDialog } from './node-dialog';
import { isValveFigure } from './pipe-groups';
import { CLOSURE_COLORS, ClosureReport } from './valve-closure';
import { PropertiesDialog } from './properties-dialog';
import { nextSelection, ViewerTarget } from './selection-cycle';

/** Atributos que nombran a un equipo sin tag (p. ej. NO_VALVULA = "V238"). */
const VALVE_NAME_ATTRIBUTE = /(^|_)(NO|NUM|NOMBRE|NAME|TAG)(_|$)/i;

@Component({
  selector: 'app-viewer-page',
  imports: [ClosureImpactDialog, DwgViewer3d, FlowlineTableDialog, NodeDialog, PropertiesDialog, RouterLink],
  templateUrl: './viewer-page.html',
  styleUrl: './viewer-page.scss',
})
export class ViewerPage {
  readonly id = input.required<string>();

  private readonly api = inject(DrawingApiService);
  private readonly session = inject(DrawingSessionService);
  private readonly catalog = inject(FigureCatalogService);

  protected readonly scene = signal<DrawingScene | null>(null);
  protected readonly assignment = signal<FigureAssignment | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  protected readonly showNames = signal(false);
  protected readonly showTexts = signal(false);
  protected readonly showFlat = signal(true);
  protected readonly topView = signal(false);
  protected readonly scale = signal(1);
  protected readonly resetRequest = signal(0);
  protected readonly focusId = signal<string | null>(null);
  protected readonly focusPipeId = signal<string | null>(null);
  /** Segmento y diámetro de cada tubería rotulada en el plano (lo emite el visor). */
  protected readonly pipeLines = signal<ReadonlyMap<string, PipeLineSummary>>(new Map());
  /** Líneas rotuladas de las tuberías de cada equipo (lo emite el visor). */
  protected readonly equipmentLines = signal<ReadonlyMap<string, PipeLineDetails[]>>(new Map());
  protected readonly query = signal('');

  /** Equipo o tubería teñido; un segundo clic sobre él abre el dialog. */
  protected readonly selection = signal<ViewerTarget | null>(null);
  /** Handles del DWG de lo seleccionado (una tubería 3D puede unir varias líneas). */
  private readonly selectionEntities = signal<string[]>([]);
  protected readonly dialogOpen = signal(false);
  /** Nodo del P&ID seleccionado (sus tuberías): el segundo clic abre su ficha en vez de las propiedades. */
  protected readonly selectedNode = signal<NodeDetails | null>(null);
  /** Extremos de la tubería seleccionada (p. ej. "Nodo 12-3.04A"), para la sección "Tramo" de su ficha. */
  private readonly selectedEnds = signal<[string, string] | null>(null);
  /** Segmento y diámetro de la tubería seleccionada, para la sección "Línea" de su ficha. */
  private readonly selectedLine = signal<PipeLineDetails | null>(null);
  /** Sentido de la tubería seleccionada (de dónde viene y hacia dónde va), para la sección "Tramo". */
  private readonly selectedFlow = signal<ViewerClick['flow'] | null>(null);
  /** Flechas del sentido del flujo sobre las tuberías. */
  protected readonly showFlow = signal(true);
  /** Lo resaltado en 3D (aguas arriba o abajo de un nodo): se quita con su botón o al hacer clic en la vista. */
  protected readonly highlight = signal<{ label: string; color: string; pipes: string[]; equipment: string[] } | null>(null);
  protected readonly nodeDialogOpen = signal(false);
  /** Datos de la tabla general de líneas de flujo (los emite el visor) y si su diálogo está abierto. */
  protected readonly flowlineTable = signal<FlowlineTableSource | null>(null);
  protected readonly flowlineTableOpen = signal(false);
  /** Simulación de cierre de válvulas: el modo (un clic sobre una válvula la cierra o reabre), las cerradas y su impacto. */
  protected readonly simulating = signal(false);
  protected readonly closedValves = signal<readonly string[]>([]);
  protected readonly closure = signal<ClosureReport | null>(null);
  protected readonly simulationNote = signal('');
  protected readonly closureDialogOpen = signal(false);
  protected readonly closureColors = CLOSURE_COLORS;

  private readonly selectedComponent = computed(() => {
    const s = this.selection();
    return s?.kind === 'equipment' ? (this.scene()?.components.find((c) => c.id === s.id) ?? null) : null;
  });

  /** Fichas del dialog; si el backend no trae la de alguna entidad, una mínima con su nombre. */
  protected readonly dialogSheets = computed<PropertySheet[]>(() => {
    const sheets = this.scene()?.properties ?? {};
    const component = this.selectedComponent();
    const a = this.assignment();
    const lines = component ? (this.equipmentLines().get(component.id) ?? []) : [];
    return this.selectionEntities().map((id) => {
      const sheet = sheets[id] ?? {
        name: component?.tag ?? component?.symbol ?? id,
        subtitle: null,
        kind: component ? 'component' : 'pipe',
        sections: [{ title: 'General', items: [{ label: 'Handle', value: id }], empty: [] }],
      };
      // Un equipo sin el atributo de su línea (p. ej. un pozo pegado como bloque) muestra el de las tuberías que le llegan
      return component?.id === id && a ? withLineAttributes(sheet, component, lines, lineLabelTagsOf(a)) : sheet;
    });
  });

  protected readonly connections = signal<ReadonlyMap<string, ComponentConnectionInfo>>(new Map());

  /**
   * Datos propios de la vista 3D. De un equipo: figura asignada y a qué se conectan sus tuberías en el modelo. De una
   * tubería: su línea según los rótulos del plano (segmento, diámetro) y lo que hay en sus extremos.
   */
  protected readonly dialogExtras = computed<PropertySection[]>(() => {
    if (this.selection()?.kind === 'pipe') {
      const sections: PropertySection[] = [];
      const line = this.selectedLine();
      if (line) {
        sections.push({
          title: 'Línea',
          items: [{ label: 'Segmento', value: line.name }, ...(line.size ? [{ label: 'Diámetro', value: line.size }] : []), { label: 'Origen', value: line.origin }],
          empty: line.size ? [] : ['Diámetro'],
        });
      }
      const ends = this.selectedEnds();
      const flow = this.selectedFlow();
      // Con sentido conocido: de dónde viene, hacia dónde va y cómo se supo; si no, sus dos extremos
      if (flow)
        sections.push({
          title: 'Tramo',
          items: [{ label: 'Desde', value: flow.from }, { label: 'Hacia', value: flow.to }, { label: 'Sentido según', value: flow.reason }],
          empty: [],
        });
      else if (ends)
        sections.push({
          title: 'Tramo',
          items: [{ label: 'Un extremo', value: ends[0] }, { label: 'Otro extremo', value: ends[1] }, { label: 'Sentido', value: 'no definido' }],
          empty: [],
        });
      return sections;
    }
    const c = this.selectedComponent();
    const a = this.assignment();
    if (!c || !a) return [];
    const items = [{ label: 'Figura 3D', value: this.describeFigure(figureOf(c, a)) }];
    const info = this.connections().get(c.id);
    if (info) {
      const model = info.modelPorts > 0 ? `modelo con ${info.modelPorts} boquillas` : 'modelo sin boquillas';
      const generated = info.drawing + info.auto;
      const parts = [
        [info.model, 'a boquillas del modelo'],
        [generated, `a ${generated === 1 ? 'boquilla generada' : 'boquillas generadas'}${info.drawing > 0 ? ` (${info.drawing} donde las dibuja el plano)` : ''}`],
        [info.surface, 'de señal a la superficie'],
      ] as const;
      const used = parts.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`);
      items.push({ label: 'Tuberías en 3D', value: used.length > 0 ? `${used.join(' · ')} (${model})` : `Sin tuberías (${model})` });
    }
    return [{ title: 'Vista 3D', items, empty: [] }];
  });

  protected readonly changeFigure = computed(() => {
    const c = this.selectedComponent();
    return c ? { drawingId: this.id(), componentId: c.id } : null;
  });

  protected readonly summary = computed(() => {
    const scene = this.scene();
    const a = this.assignment();
    if (!scene || !a) return null;
    let modeled = 0, flat = 0, omitted = 0;
    for (const c of scene.components) {
      const f = figureOf(c, a);
      if (f === OMIT_FIGURE) omitted++;
      else if (f === null || f === OUTLINE_FIGURE) flat++;
      else modeled++;
    }
    return { modeled, flat, omitted, pipes: pipeCount(scene, a) };
  });

  /** Tuberías cuyo segmento (rótulo del plano) coincide con la búsqueda. */
  protected readonly pipeMatches = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (q.length < 2) return [];
    return [...this.pipeLines()]
      .filter(([, line]) => line.name.toLowerCase().includes(q))
      .map(([runId, line]) => ({ runId, ...line }))
      .slice(0, 12);
  });

  /** Búsqueda por tag, símbolo o handle. */
  protected readonly matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (q.length < 2) return [];
    return (this.scene()?.components ?? [])
      .filter((c) => [c.id, c.tag ?? '', c.symbol ?? '', c.symbolLabel ?? '', ...Object.values(c.attributes ?? {})].some((v) => v.toLowerCase().includes(q)))
      .slice(0, 12);
  });

  constructor() {
    void this.catalog.load().catch(() => undefined);
    effect(() => {
      const id = this.id();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const fetched = this.session.cached(id) ?? (await firstValueFrom(forkJoin({ scene: this.api.getScene(id), assignment: this.api.getAssignments(id) })));
      const data = { scene: fetched.scene, assignment: withSuggestedFigures(fetched.scene, fetched.assignment) };
      this.session.open(id, data.scene, data.assignment);
      this.scene.set(data.scene);
      this.assignment.set(data.assignment);
    } catch (error) {
      this.error.set(describeHttpError(error));
    } finally {
      this.loading.set(false);
    }
  }

  protected goTo(componentId: string): void {
    this.selection.set({ kind: 'equipment', id: componentId });
    this.selectionEntities.set([componentId]);
    this.focusId.set(componentId);
    this.query.set('');
  }

  /** 1er clic tiñe, 2º clic sobre lo mismo abre sus propiedades, clic en el vacío limpia. */
  protected onTargetClick(click: ViewerClick | null): void {
    // En modo simulación, un clic sobre una válvula la cierra o la reabre en vez de seleccionarla
    if (this.simulating() && click?.kind === 'equipment' && !click.node && this.toggleValve(click.id)) return;
    // Un clic en el vacío quita el resaltado (sobre algo, se mantiene para seguir recorriéndolo)
    if (!click) this.highlight.set(null);
    const { selection, openDialog } = nextSelection(this.selection(), click);
    this.selection.set(selection);
    if (click && !openDialog) this.selectionEntities.set(click.entityIds);
    if (!selection) this.selectionEntities.set([]);
    this.selectedNode.set(click?.node ?? null);
    this.selectedEnds.set(click?.ends ?? null);
    this.selectedFlow.set(click?.flow ?? null);
    this.selectedLine.set(click?.line ?? null);
    this.dialogOpen.set(openDialog && !click?.node && this.selectionEntities().length > 0);
    this.nodeDialogOpen.set(openDialog && !!click?.node);
  }

  /** Nombre en la búsqueda: el tag o, si no tiene (p. ej. un nodo), el valor de su atributo. */
  protected displayName(component: Parameters<typeof nodeName>[0]): string {
    return nodeName(component);
  }

  /** Resultado de la búsqueda por segmento: selecciona la tubería y la enfoca. */
  protected goToPipe(runId: string): void {
    const line = this.pipeLines().get(runId);
    this.selection.set({ kind: 'pipe', id: runId });
    this.selectionEntities.set(line?.entityIds ?? []);
    this.selectedNode.set(null);
    this.selectedEnds.set(null);
    this.selectedFlow.set(null);
    this.selectedLine.set(null);
    this.focusPipeId.set(runId);
    this.query.set('');
  }

  /** "Ver en 3D" en la ficha de un nodo: selecciona esa tubería. */
  /** Tiñe en 3D lo de un lado del nodo (lo pide su ficha). */
  protected showHighlight(event: { label: string; side: TraceSide; color: string }): void {
    this.highlight.set({ label: event.label, color: event.color, pipes: event.side.highlight.pipes, equipment: event.side.highlight.equipment });
  }

  protected showNodePipe(pipe: NodePipe): void {
    this.selection.set({ kind: 'pipe', id: pipe.runId });
    this.selectionEntities.set(pipe.entityIds);
    this.selectedNode.set(null);
    this.selectedEnds.set(null);
    this.selectedFlow.set(null);
  }

  /**
   * Simulación de cierre: cierra o reabre la válvula. Devuelve false si el equipo no es una válvula (el clic sigue su
   * curso normal); una válvula que ya está cerrada en el plano no cambia y se avisa.
   */
  private toggleValve(componentId: string): boolean {
    const scene = this.scene();
    const a = this.assignment();
    const component = scene?.components.find((c) => c.id === componentId);
    if (!scene || !a || !component || !isValveFigure(figureOf(component, a))) return false;
    // Su número de válvula (p. ej. NO_VALVULA = "V824"), no su primer atributo (el diámetro)
    const name = component.tag ?? Object.entries(component.attributes ?? {}).find(([key, value]) => VALVE_NAME_ATTRIBUTE.test(key) && value.trim())?.[1].trim() ?? nodeName(component);
    if (closedGroupsOf(scene.groups, a).includes(component.groupKey)) {
      this.simulationNote.set(`${name} ya está cerrada en el plano.`);
      return true;
    }
    const closing = !this.closedValves().includes(componentId);
    this.closedValves.update((ids) => (closing ? [...ids, componentId] : ids.filter((id) => id !== componentId)));
    this.simulationNote.set(closing ? `${name} cerrada.` : `${name} reabierta.`);
    return true;
  }

  /** Reabre todas las válvulas de la simulación. */
  protected clearSimulation(): void {
    this.closedValves.set([]);
    this.simulationNote.set('');
    this.closureDialogOpen.set(false);
  }

  /** Reabre una válvula desde el detalle del impacto; al reabrir la última, el detalle se cierra. */
  protected reopenValve(componentId: string): void {
    this.closedValves.update((ids) => ids.filter((id) => id !== componentId));
    this.simulationNote.set('');
    if (this.closedValves().length === 0) this.closureDialogOpen.set(false);
  }

  /** "Ver en 3D" en la tabla general de líneas de flujo: selecciona la tubería y la enfoca. */
  protected showFlowline(pipe: NodePipe): void {
    this.showNodePipe(pipe);
    this.selectedLine.set(null);
    this.focusPipeId.set(pipe.runId);
  }

  protected setScale(value: string): void {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) this.scale.set(n);
  }

  private describeFigure(figureId: string | null): string {
    if (!figureId) return 'Sin figura (silueta 2D)';
    if (figureId === OUTLINE_FIGURE) return 'Silueta 2D';
    if (figureId === OMIT_FIGURE) return 'Omitido';
    return this.catalog.label(figureId);
  }
}
