import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { ComponentDto, DrawingScene, FigureAssignment, NODE_FIGURE } from '../../core/models/drawing.models';
import { addNodeModels, describeRunEnd, FlowlineTableRow, NodeDetails, nodeDetails, NodePlacement, placeNodes, RunDescriber, runName, TraceSide } from './dwg-process-nodes';
import { FlowlineRow, flowlineRows, traceFlow } from './flow-trace';
import { FlowlineTableSource } from './flowline-table';
import { CLOSURE_COLORS, closureImpact, ClosureNamed, ClosurePipe, ClosureReport } from './valve-closure';
import { loadModel, ModelTemplate } from './engine/diagram-3d-models';
import { closedGroupsOf, figureOf, lineLabelTagsOf } from '../assign/assignment-state';
import { assignLineLabels, collectLineLabels, RunLine } from './line-labels';
import { isValveFigure, theoreticalPipes, wellRole } from './pipe-groups';
import { FlowReason, inferFlow, isSureFlow } from './flow-direction';
import { buildPipeNetwork, mergeTwoWayJunctions, PipeNetwork, PipeRunEnd, withoutDanglingRuns, withoutEnclosedLoops } from '../../shared/diagram-3d/diagram-pipe-network';
import { DiagramPoint } from '../../shared/diagram-3d/diagram-svg.models';
import { computeDiagramTopology } from '../../shared/diagram-3d/diagram-topology';
import { addGeneratedNozzles, NozzleAnchors, NozzleStats } from './dwg-nozzles';
import { adaptDrawingScene, baseArrowId } from './dwg-scene-adapter';
import { buildFlatLayer } from './dwg-flat-layer';
import { buildEquipmentGroup, EquipmentAssets, loadEquipmentAssets } from './engine/diagram-3d-equipment';
import { PlanDirection } from './engine/diagram-3d-fittings';
import { buildLabelModel } from './engine/diagram-3d-label-model';
import { buildLabelsGroup } from './engine/diagram-3d-labels';
import { computeDiagramLayout, DiagramLayout, EquipmentPlacement, PAD_MARGIN } from './engine/diagram-3d-layout';
import { EquipmentOrientation, EquipmentRotation } from './engine/diagram-3d-orientation';
import { BypassObstacle, bypassEquipment } from './engine/diagram-3d-pipe-bypass';
import { buildFlowArrowsGroup } from './engine/diagram-3d-flow-arrows';
import { resolveCrossings } from './engine/diagram-3d-pipe-crossings';
import { PlanBox, routePipeRuns, RoutingContext } from './engine/diagram-3d-pipe-routing';
import { computeOrientations } from './dwg-orientation';
import { buildPipesGroup, PIPE_CENTER_HEIGHT, pipeDiameter, PipeJoint } from './engine/diagram-3d-pipes';
import { Diagram3dScene } from './engine/diagram-3d-scene';
import { entityIdsOfRun, ViewerTarget } from './selection-cycle';

/** Metros por px del motor con escala 1 (el componente mediano mide 40 px → 2 m). */
const BASE_PX_TO_METERS = 0.05;
/** Los componentes más chicos que esto (× el tamaño mediano) no llevan losa: son accesorios en línea. */
const PAD_MIN_RELATIVE_SIZE = 1.8;

/** Clic sobre un equipo o una tubería 3D, con los handles del DWG que representa (una tubería puede unir varias líneas). */
export interface ViewerClick extends ViewerTarget {
  entityIds: string[];
  /** Si lo clicado es un nodo del P&ID: su nombre y sus tuberías. */
  node?: NodeDetails;
  /** Si es una tubería: lo que hay en cada extremo (p. ej. "Nodo 12-3.04A"). */
  ends?: [string, string];
  /** Si se sabe el sentido de la tubería: de dónde viene, hacia dónde va y cómo se supo. */
  flow?: { from: string; to: string; reason: string };
  /** Si es una tubería rotulada en el plano: su segmento, diámetro y de dónde salen. */
  line?: PipeLineDetails;
}

/** Nombre y diámetro de una tubería según los rótulos del plano, y de dónde salen (para su ficha). */
export interface PipeLineDetails {
  name: string;
  size: string | null;
  origin: string;
}

/** Lo que la página necesita de cada tubería rotulada para buscarla por su segmento. */
export interface PipeLineSummary {
  name: string;
  size: string | null;
  entityIds: string[];
}

/** Cómo se conectan las tuberías a un componente con figura 3D (para la ficha del elemento). */
/** Cómo terminan las tuberías de un equipo con figura 3D (para su ficha). */
export type ComponentConnectionInfo = NozzleStats;

/** Atributos que nombran a un equipo sin tag (p. ej. POZO_NO = "LY-224", NO_VALVULA = "V238"). */
const NAME_ATTRIBUTE = /(^|_)(NO|NUM|NOMBRE|NAME|TAG)(_|$)/i;

const WEBGL_UNSUPPORTED = 'El navegador no soporta la vista 3D (WebGL).';
const WEBGL_CONTEXT_LOST = 'Se perdió el contexto gráfico de la vista 3D. Recargue la página.';

/**
 * Vista 3D de un DWG: adapta la escena y la asignación de figuras al modelo 2D del motor de SigcoNims y arma las capas
 * (equipos, tuberías, trazo plano y etiquetas). Se carga con @defer para que three.js no entre en el bundle inicial.
 */
@Component({
  selector: 'app-dwg-viewer-3d',
  template: `
    <div #canvasHost class="canvas-host"></div>
    @if (webglError()) {
      <p class="overlay-message alert alert-danger" role="alert">{{ webglError() }}</p>
    } @else if (loadingText()) {
      <p class="overlay-message loading" aria-live="polite">{{ loadingText() }}</p>
    }
    @if (hovered(); as h) {
      <div class="tooltip" [style.left.px]="h.x + 12" [style.top.px]="h.y + 12">{{ h.label }}</div>
    }
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; overflow: hidden; }
    .canvas-host { position: absolute; inset: 0; }
    .overlay-message { position: absolute; top: 0.75rem; left: 50%; transform: translateX(-50%); margin: 0; }
    .loading { background: rgb(255 255 255 / 90%); padding: 0.4rem 0.8rem; border-radius: 6px; box-shadow: var(--shadow); }
    .tooltip { position: absolute; pointer-events: none; background: #1c2430; color: #fff; padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; white-space: nowrap; }
  `,
})
export class DwgViewer3d {
  readonly scene = input.required<DrawingScene>();
  readonly assignment = input.required<FigureAssignment>();
  readonly showNames = input(false);
  readonly showTexts = input(false);
  readonly showFlat = input(true);
  /** Flechas del sentido del flujo sobre las tuberías. */
  readonly showFlow = input(true);
  /** Tuberías (ids de tubería teórica) y equipos a teñir de un color (p. ej. lo que hay aguas arriba de un nodo). */
  readonly highlight = input<{ pipes: readonly string[]; equipment: readonly string[]; color: string } | null>(null);
  /** Simulación de cierre: válvulas (ids de equipo) que se dan por cerradas además de las que ya lo están en el plano. */
  readonly closedValves = input<readonly string[]>([]);
  readonly topView = input(false);
  /** Multiplica el tamaño de todo (metros por unidad del dibujo). */
  readonly scale = input(1);
  /** Equipo o tubería teñido (la tubería por el id de su recorrido 3D). */
  readonly selection = input<ViewerTarget | null>(null);
  /**
   * Cada cambio vuelve a encuadrar la vista. Es un contador y no un método porque el padre no puede referenciar esta
   * clase sin sacarla del @defer (y con ella three.js).
   */
  readonly resetRequest = input(0);
  /** Componente a enfocar con la cámara (búsqueda del panel); null = ninguno. */
  readonly focusId = input<string | null>(null);
  /** Tubería 3D (id del recorrido) a enfocar con la cámara; null = ninguna. */
  readonly focusPipeId = input<string | null>(null);
  /** Clic sobre la vista: equipo, tubería (con las entidades del DWG que la forman) o null en el vacío. */
  readonly targetClick = output<ViewerClick | null>();
  /** Conexión de las tuberías por componente; se emite cada vez que se recalcula. */
  readonly connectionsChange = output<ReadonlyMap<string, ComponentConnectionInfo>>();
  /** Segmento y diámetro de cada tubería rotulada (id del recorrido → datos); se emite cada vez que se recalcula. */
  readonly pipeLinesChange = output<ReadonlyMap<string, PipeLineSummary>>();
  /** Líneas rotuladas de las tuberías que llegan a cada equipo (id del equipo → líneas); se emite cada vez que se recalcula. */
  readonly equipmentLinesChange = output<ReadonlyMap<string, PipeLineDetails[]>>();
  /** Datos de la tabla general de líneas de flujo (todas las tuberías que salen de los equipos elegidos). */
  readonly flowlineTableChange = output<FlowlineTableSource>();
  /** Impacto de la simulación de cierre de válvulas, con nombres; null si no se simula nada. */
  readonly closureChange = output<ClosureReport | null>();

  protected readonly webglError = signal('');
  protected readonly loadingText = signal('');
  protected readonly hovered = signal<{ label: string; x: number; y: number } | null>(null);

  private readonly canvasHost = viewChild.required<ElementRef<HTMLDivElement>>('canvasHost');
  private readonly view = signal<Diagram3dScene | null>(null);
  private readonly assets = signal<EquipmentAssets | null>(null);

  private readonly adapted = computed(() => adaptDrawingScene(this.scene(), this.assignment(), { includeTexts: this.showTexts() }));
  private readonly diagram = computed(() => this.adapted().diagram);
  private readonly pxToMeters = computed(() => BASE_PX_TO_METERS * this.scale());
  private readonly topology = computed(() => computeDiagramTopology(this.diagram()));
  /** Las tuberías terminan en los nodos del P&ID: cada tramo entre nodos es una tubería distinta. */
  /**
   * Las tuberías con un extremo libre (que no llegan a nada por un lado) no se dibujan; las uniones que quedan con dos
   * tuberías son esquinas de una misma tubería (codo, no te).
   */
  private readonly network = computed(() => {
    const rects = new Map(this.diagram().images.filter((i) => i.kind === 'equipment').map((i) => [i.id, i.rect]));
    // Un trazo que empieza y termina en el mismo equipo sin salir de su caja es dibujo del símbolo: se deja plano
    return withoutEnclosedLoops(
      mergeTwoWayJunctions(withoutDanglingRuns(buildPipeNetwork(this.diagram().arrows, this.topology(), { stops: this.adapted().nodes }))),
      (id) => rects.get(id),
    );
  });
  /** La escena adaptada con los lazos encerrados en un equipo como líneas planas (ya no son tuberías). */
  private readonly flatScene = computed(() => {
    const adapted = this.adapted();
    const lineIds = new Set(this.scene().lines.map((l) => l.id));
    const loopIds = new Set(this.network().enclosed.flatMap((run) => entityIdsOfRun(run.arrowIds, lineIds)));
    if (loopIds.size === 0) return adapted;
    return { ...adapted, flatLines: [...adapted.flatLines, ...this.scene().lines.filter((l) => loopIds.has(l.id))] };
  });
  /** Modelo de los nodos (node.glb); se carga solo si el dibujo tiene nodos. */
  private readonly nodeTemplate = signal<ModelTemplate | null>(null);
  private readonly nodeById = computed(() => new Map(this.adapted().nodes.map((n) => [n.id, n])));
  private readonly nodePlacements = computed<NodePlacement[]>(() => {
    const template = this.nodeTemplate();
    if (!template) return [];
    const pxToMeters = this.pxToMeters();
    const out = template.ports.find((p) => p.role === 'out' && p.index === 1)?.direction;
    return placeNodes(this.adapted().nodes, this.network(), {
      pxToMeters,
      height: PIPE_CENTER_HEIGHT,
      diameterOf: (strokeWidth) => pipeDiameter(strokeWidth, pxToMeters),
      modelAxis: out && Math.hypot(out.x, out.z) > 1e-6 ? { x: out.x, z: out.z } : { x: 1, z: 0 },
      modelSize: template.size,
    });
  });
  /** Figuras distintas en uso: los modelos solo se vuelven a cargar si cambia este conjunto. */
  private readonly figureNames = computed(
    () => [...new Set(this.diagram().images.filter((i) => i.kind === 'equipment').map((i) => i.name))].sort().join('|'),
    { equal: (a, b) => a === b },
  );
  private readonly componentById = computed(() => new Map(this.scene().components.map((c) => [c.id, c])));
  /** Entidades del DWG de cada tubería 3D (id del recorrido → handles). */
  /** Rótulos de línea del plano (atributos de bloque elegidos en la asignación) y la línea de cada tubería 3D. */
  private readonly lineLabels = computed(() => {
    const adapted = this.adapted();
    const scene = this.scene();
    return collectLineLabels(scene.texts, scene.components, lineLabelTagsOf(this.assignment()), adapted.toPx, adapted.unitToPx);
  });
  private readonly runLines = computed(() => assignLineLabels(this.lineLabels(), this.network().runs));
  private readonly runEntities = computed(() => {
    const lineIds = new Set(this.scene().lines.map((l) => l.id));
    // Con las líneas dibujadas encima de las suyas (copias que se quitaron al armar la red)
    const overlapped = this.adapted().overlapped;
    const withCovered = (arrowIds: readonly string[]) => [...arrowIds, ...arrowIds.flatMap((id) => overlapped.get(baseArrowId(id)) ?? [])];
    return new Map(this.network().runs.map((run) => [run.id, entityIdsOfRun(withCovered(run.arrowIds), lineIds)]));
  });
  /**
   * Tuberías teóricas: se selecciona la tubería completa por la que pasa la misma corriente, a través de las válvulas en
   * línea (figura de válvula) y de las esquinas entre tuberías de distinto color. El id de la selección es el de su grupo.
   */
  private readonly pipeGroups = computed(() => {
    const assignment = this.assignment();
    const components = this.componentById();
    const isClosed = this.isClosed();
    // Una válvula cerrada corta el paso: separa dos tuberías teóricas
    return theoreticalPipes(this.network(), (id) => {
      const component = components.get(id);
      return !!component && isValveFigure(figureOf(component, assignment)) && !isClosed(component);
    });
  });
  /** Tipos de válvula cerrados: los marcados en la asignación o, si nunca se marcaron, los sugeridos por su nombre. */
  private readonly closedGroups = computed(() => new Set(closedGroupsOf(this.scene().groups, this.assignment())));
  /** La válvula está cerrada: por su tipo en el plano o porque se cerró en la simulación. */
  private readonly isClosed = computed(() => {
    const closedGroups = this.closedGroups();
    const simulated = new Set(this.closedValves());
    return (component: Pick<ComponentDto, 'id' | 'groupKey'>) => closedGroups.has(component.groupKey) || simulated.has(component.id);
  });
  /**
   * Impacto de la simulación de cierre de válvulas (ids): los pozos que quedan sin salida, las tuberías que quedan sin
   * flujo y las salidas que dejan de recibir, respecto de la red como está en el plano. null si no se simula nada.
   */
  private readonly closure = computed(() => {
    const closing = new Set(this.closedValves());
    if (closing.size === 0) return null;
    const assignment = this.assignment();
    const components = this.componentById();
    const closedGroups = this.closedGroups();
    return closureImpact({
      runs: this.network().runs,
      roleOf: (id) => {
        const component = components.get(id);
        if (!component) return null;
        const figure = figureOf(component, assignment);
        return isValveFigure(figure) ? 'valve' : wellRole(component, figure);
      },
      closedBefore: (id) => closedGroups.has(components.get(id)?.groupKey ?? ''),
      closing,
    });
  });
  /** Tuberías teóricas que quedan sin flujo en la simulación (las que tienen alguna de sus tuberías sin flujo). */
  private readonly deadGroups = computed(() => {
    const groupOf = this.pipeGroups().groupOf;
    return new Set((this.closure()?.deadRuns ?? []).map((runId) => groupOf.get(runId) ?? runId));
  });
  /** Sentido del flujo de cada tubería teórica: por las flechas y válvulas check del plano, Plant 3D o deducido por la red. */
  private readonly flows = computed(() => {
    const adapted = this.adapted();
    const scene = this.scene();
    const assignment = this.assignment();
    const components = this.componentById();
    const directedArrows = new Set(adapted.diagram.arrows.filter((a) => a.hasHead).map((a) => a.id));
    const network = this.network();
    const isClosed = this.isClosed();
    // Un símbolo con flecha que la tubería atraviesa (una válvula check sin figura 3D: la tubería no termina en él) marca
    // el sentido como una flecha suelta en su posición
    const endpoints = new Set(network.runs.flatMap((r) => [r.start, r.end]).flatMap((e) => (e.kind === 'equipment' ? [e.connection.equipmentId] : [])));
    const crossedMarks = scene.components
      .filter((c) => c.flowDirection && !endpoints.has(c.id))
      .map((c) => {
        const direction = { x: c.flowDirection![0], y: -c.flowDirection![1] };
        const length = c.size * adapted.unitToPx;
        const center = adapted.toPx(c.position);
        return { tip: { x: center.x + (direction.x * length) / 2, y: center.y + (direction.y * length) / 2 }, direction, length, equipmentId: c.id };
      });
    return inferFlow({
      network,
      groups: this.pipeGroups(),
      // En px la Y crece hacia abajo
      arrows: [
        ...(scene.flowArrows ?? []).map((a) => ({ tip: adapted.toPx(a.tip), direction: { x: a.direction[0], y: -a.direction[1] }, length: a.length * adapted.unitToPx })),
        ...crossedMarks,
      ],
      equipmentFlow: new Map(scene.components.filter((c) => c.flowDirection).map((c) => [c.id, { x: c.flowDirection![0], y: -c.flowDirection![1] }])),
      directedRunIds: new Set(network.runs.filter((r) => r.flowConsistent && r.arrowIds.some((id) => directedArrows.has(id))).map((r) => r.id)),
      roleOf: (id) => {
        const component = components.get(id);
        if (!component) return null;
        const figure = figureOf(component, assignment);
        // Una válvula cerrada corta el paso; cualquier otra válvula en un extremo es ciega (ni origen ni destino)
        if (isClosed(component)) return 'closed';
        if (isValveFigure(figure)) return 'neutral';
        return wellRole(component, figure);
      },
    });
  });
  /** Entidades del DWG de cada tubería teórica (id del grupo → handles). */
  private readonly groupEntities = computed(() => {
    const entities = this.runEntities();
    const result = new Map<string, string[]>();
    this.pipeGroups().runsOf.forEach((runs, groupId) => result.set(groupId, [...new Set(runs.flatMap((run) => entities.get(run.id) ?? []))]));
    return result;
  });
  /** Línea de cada tubería teórica: los nombres y diámetros distintos de sus tuberías rotuladas. */
  private readonly groupLines = computed(() => {
    const lines = this.runLines();
    const result = new Map<string, RunLine>();
    this.pipeGroups().runsOf.forEach((runs, groupId) => {
      const own = runs.map((run) => lines.get(run.id)).filter((line): line is RunLine => !!line);
      if (own.length === 0) return;
      const names = [...new Set(own.flatMap((line) => line.name.split(' / ')))];
      const sizes = [...new Set(own.flatMap((line) => (line.size ? line.size.split(' / ') : [])))];
      const labels = own.flatMap((line) => line.labels);
      result.set(groupId, {
        name: names.join(' / '),
        size: sizes.length ? sizes.join(' / ') : null,
        labels,
        inheritedVia: labels.length > 0 ? null : own[0].inheritedVia,
      });
    });
    return result;
  });

  /**
   * Giro de cada equipo y boquilla de cada tubería: los modelos con boquillas se giran hacia sus tuberías; el resto
   * conserva el giro del símbolo. Las boquillas salen del .glb, así que un modelo nuevo con boquillas se usa solo.
   */
  private readonly orientations = computed(() => {
    const assets = this.assets();
    if (!assets) return new Map<string, EquipmentOrientation>();
    const adapted = this.adapted();
    return computeOrientations(this.diagram().images, assets.templates, this.topology(), {
      isSignal: adapted.isSignal,
      strictRoles: true,
    });
  });

  private readonly layout = computed<DiagramLayout | null>(() => {
    const assets = this.assets();
    if (!assets) return null;
    const diagram = this.diagram();
    const rotations = new Map<string, EquipmentRotation>([...this.orientations()].map(([id, o]) => [id, o.rotation]));
    const layout = computeDiagramLayout(diagram.images, {
      mode: 'icon', // cada modelo ocupa la caja de su símbolo en el plano
      pxToMeters: this.pxToMeters(),
      modelSizes: new Map([...assets.templates].map(([name, template]) => [name, template.size])),
      contentBounds: diagram.contentBounds,
      rotations,
    });
    return withoutInlinePads(layout);
  });

  constructor() {
    afterNextRender(() => this.createScene());
    inject(DestroyRef).onDestroy(() => this.view()?.dispose());

    // Modelo de los nodos: una sola vez, cuando el dibujo tiene alguno
    effect(() => {
      if (this.adapted().nodes.length === 0 || untracked(this.nodeTemplate)) return;
      void loadModel(NODE_FIGURE).then((template) => this.nodeTemplate.set(template));
    });

    // Modelos de las figuras en uso; se descarta el resultado si cambió la asignación mientras tanto
    effect((onCleanup) => {
      this.figureNames();
      const images = untracked(this.diagram).images;
      let cancelled = false;
      onCleanup(() => (cancelled = true));
      untracked(() => this.loadingText.set('Cargando figuras…'));
      void loadEquipmentAssets(images, (loaded, total) => {
        if (!cancelled && total > 0) this.loadingText.set(`Cargando figuras ${loaded}/${total}`);
      }).then((assets) => {
        if (cancelled) return;
        this.assets.set(assets);
        this.loadingText.set('');
      });
    });

    effect(() => {
      const view = this.view();
      const layout = this.layout();
      const assets = this.assets();
      if (!view || !layout || !assets) return;
      const pxToMeters = layout.pxToMeters;
      const network = this.network();

      const adapted = this.adapted();

      const equipment = buildEquipmentGroup(layout, assets, view.maxAnisotropy);
      const nodeTemplate = this.nodeTemplate();
      if (nodeTemplate) addNodeModels(equipment, this.nodePlacements(), nodeTemplate);
      const nozzles = new NozzleAnchors({
        pxToMeters,
        pipeHeight: PIPE_CENTER_HEIGHT,
        placements: new Map(layout.placements.map((p) => [p.id, p])),
        equipment,
        orientations: untracked(this.orientations),
        portsOf: (figure) => assets.templates.get(figure)?.ports ?? [],
        drawnNozzles: adapted.nozzles,
        isSignal: adapted.isSignal,
      });
      const diameterOf = (strokeWidth: number) => pipeDiameter(strokeWidth, pxToMeters);
      // Las que pasan junto a un equipo sin terminar en él lo rodean en vez de atravesar su modelo
      const { pipes: routed } = bypassEquipment(routePipeRuns(network.runs, routingContext(pxToMeters, layout, nozzles)), obstaclesOf(layout.placements), {
        diameterOf,
        connectedOf: equipmentOfRuns(network),
      });
      // Las tuberías que se cruzan sin unirse: una pasa por debajo de la otra
      const crossed = resolveCrossings(routed, network.crossings, { pxToMeters, diameterOf });
      // Los cuellos de las boquillas generadas van dentro de su equipo: se tiñen y se seleccionan con él
      addGeneratedNozzles(equipment, nozzles.generated);
      view.setLayer('equipment', equipment);
      const onEquipment = blockedBy(layout.placements);
      const blocked = (x: number, z: number) => onEquipment(x, z) || crossed.blocked(x, z);
      // Cada tubo lleva el id de su tubería teórica: un clic selecciona (y tiñe) la tubería completa
      const groupOf = this.pipeGroups().groupOf;
      const pipes = crossed.pipes.map((pipe) => ({ ...pipe, id: groupOf.get(pipe.id) ?? pipe.id }));
      view.setLayer('pipes', buildPipesGroup(pipes, pxToMeters, junctionJoints(network), { blocked, sleeper: assets.sleeper ?? null }));
      view.setLayer('overlay', buildFlatLayer(this.flatScene(), pxToMeters), untracked(this.showFlat));
      // Flechas del sentido del flujo, sobre el recorrido 3D de cada tubería (ya llevado a sus boquillas y desvíos)
      const flows = this.flows();
      const groups = this.pipeGroups();
      const dead = this.deadGroups();
      const flowPaths = crossed.pipes.flatMap((pipe) => {
        const groupId = groups.groupOf.get(pipe.id);
        const flow = groupId ? flows.get(groupId) : undefined;
        const along = groups.forwardOf.get(pipe.id);
        // Una tubería que queda sin flujo en la simulación no lleva flechas
        if (!flow || along === undefined || dead.has(groupId!)) return [];
        return [{ path: pipe.path, forward: flow.forward === along, sure: isSureFlow(flow.reason), radius: diameterOf(pipe.strokeWidth) / 2 }];
      });
      view.setLayer('flow', buildFlowArrowsGroup(flowPaths), untracked(this.showFlow));
      view.setDiagramBounds(layout.bounds);
      // Cómo terminó cada conexión, para la ficha del equipo
      this.connectionsChange.emit(nozzles.allStats);
    });

    effect(() => {
      const view = this.view();
      const layout = this.layout();
      if (!view || !layout) return;
      const model = buildLabelModel(this.diagram(), [], false);
      // Los nodos llevan su nombre (atributo del bloque) como un tag más
      const nodes = this.nodePlacements();
      model.names.push(...nodes.map((n) => ({ equipmentId: n.id, text: n.name })));
      const labels = buildLabelsGroup(model, {
        pxToMeters: layout.pxToMeters,
        placements: [...layout.placements, ...nodes],
        showNames: this.showNames(),
        showValues: this.showTexts(),
        onCardClick: () => undefined,
        onSegmentClick: () => undefined,
      });
      view.setLayer('labels', labels);
    });

    effect(() => this.view()?.setLayerVisible('overlay', this.showFlat()));
    effect(() => this.view()?.setLayerVisible('flow', this.showFlow()));
    // Resaltado (aguas arriba/abajo de un nodo): la selección lo tapa solo en lo seleccionado
    effect(() => {
      const view = this.view();
      const h = this.highlight();
      if (!view) return;
      // Simulación de cierre: válvulas cerradas y pozos que quedan sin salida; el resaltado de un nodo, si lo hay, va
      // encima
      const closure = this.closure();
      const equipment = new Map<string, string>([
        ...(closure?.isolatedWells ?? []).map((id): [string, string] => [id, CLOSURE_COLORS.well]),
        ...this.closedValves().map((id): [string, string] => [id, CLOSURE_COLORS.valve]),
        ...(h?.equipment ?? []).map((id): [string, string] => [id, h!.color]),
      ]);
      view.setRiskColors(equipment, new Map((h?.pipes ?? []).map((id) => [id, h!.color])));
      // Las tuberías sin flujo se pintan de gris (un tinte sumado a su color no se distinguiría)
      view.setPipePaint(new Map([...this.deadGroups()].map((id) => [id, CLOSURE_COLORS.pipe])));
    });
    // Reporte de la simulación, con nombres: se emite cada vez que cambia
    effect(() => {
      const closure = this.closure();
      if (!closure) {
        this.closureChange.emit(null);
        return;
      }
      const groups = this.pipeGroups();
      const entities = this.groupEntities();
      this.groupLines();
      const pipeOf = (groupId: string): ClosurePipe => ({ runId: groupId, name: this.groupName(groupId), entityIds: entities.get(groupId) ?? [] });
      const named = (id: string): ClosureNamed => ({ id, name: this.pointName(`equipment:${id}`) });
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es', { numeric: true });
      // Línea de flujo de un pozo: la tubería teórica que sale de él
      const flowlineOf = (wellId: string) => {
        const run = this.network().runs.find((r) => [r.start, r.end].some((e) => e.kind === 'equipment' && e.connection.equipmentId === wellId));
        const groupId = run ? groups.groupOf.get(run.id) : undefined;
        return groupId ? pipeOf(groupId) : null;
      };
      this.closureChange.emit({
        valves: this.closedValves().map(named).sort(byName),
        wells: closure.isolatedWells.map((id) => ({ ...named(id), flowline: flowlineOf(id) })).sort(byName),
        pipes: [...this.deadGroups()].map(pipeOf).sort(byName),
        outlets: closure.dryOutlets.map(named).sort(byName),
      });
    });
    effect(() => this.view()?.setTopView(this.topView()));
    effect(() => this.view()?.setSelection(this.selection()));
    // Al rearmar la red cambian los recorridos: una tubería seleccionada que ya no existe deja de estarlo
    effect(() => {
      const groups = this.groupEntities();
      const selection = untracked(this.selection);
      if (selection?.kind === 'pipe' && !groups.has(selection.id)) this.targetClick.emit(null);
    });
    effect(() => {
      if (this.resetRequest() > 0) untracked(this.view)?.resetView();
    });
    effect(() => {
      // Por tubería teórica: buscar un segmento selecciona la tubería completa
      const entities = this.groupEntities();
      const lines = new Map<string, PipeLineSummary>();
      this.groupLines().forEach((line, groupId) => lines.set(groupId, { name: line.name, size: line.size, entityIds: entities.get(groupId) ?? [] }));
      this.pipeLinesChange.emit(lines);
    });
    // La línea de cada equipo: la del rótulo de las tuberías que llegan a él (p. ej. un pozo pegado sin su SEGMENT)
    effect(() => {
      const runLines = this.runLines();
      const byEquipment = new Map<string, PipeLineDetails[]>();
      for (const run of this.network().runs) {
        const line = runLines.get(run.id);
        if (!line) continue;
        for (const end of [run.start, run.end]) {
          if (end.kind !== 'equipment') continue;
          const list = byEquipment.get(end.connection.equipmentId) ?? [];
          if (!list.some((l) => l.name === line.name && l.size === line.size))
            list.push({ name: line.name, size: line.size, origin: untracked(() => this.lineOrigin(line)) });
          byEquipment.set(end.connection.equipmentId, list);
        }
      }
      this.equipmentLinesChange.emit(byEquipment);
    });
    // Tabla general de líneas de flujo: se vuelve a emitir cuando cambia la red, el sentido o los nombres
    effect(() => {
      this.groupLines();
      this.groupEntities();
      this.nodeById();
      const source = this.flowlineTableSource();
      this.flowlineTableChange.emit(source);
    });
    // Enfoca una tubería: el centro de su recorrido, con una caja del tamaño de lo que ocupa
    effect(() => {
      const id = this.focusPipeId();
      const view = this.view();
      const runs = id ? (this.pipeGroups().runsOf.get(id) ?? this.network().runs.filter((r) => r.id === id)) : [];
      if (!view || runs.length === 0) return;
      const k = this.pxToMeters();
      const points = runs.flatMap((run) => run.segments.flatMap((sg) => [sg.from, sg.to]));
      const xs = points.map((p) => p.x * k);
      const zs = points.map((p) => p.y * k);
      const size = { x: Math.max(1, Math.max(...xs) - Math.min(...xs)), y: 1, z: Math.max(1, Math.max(...zs) - Math.min(...zs)) };
      const center = { x: (Math.max(...xs) + Math.min(...xs)) / 2, y: PIPE_CENTER_HEIGHT, z: (Math.max(...zs) + Math.min(...zs)) / 2 };
      untracked(() => view.focusOnTarget(center, size, true));
    });
    effect(() => {
      const id = this.focusId();
      const view = this.view();
      const placement = id ? (this.layout()?.placements.find((p) => p.id === id) ?? this.nodePlacements().find((n) => n.id === id)) : undefined;
      if (!view || !placement) return;
      const { position, size } = placement;
      // El origen de un nodo es su núcleo (sobre la tubería); el de un equipo, su base
      const isNode = this.nodeById().has(placement.id);
      untracked(() => view.focusOnTarget({ x: position.x, y: isNode ? position.y : position.y + size.y / 2, z: position.z }, size, true));
    });
  }

  private describe(target: ViewerTarget): string {
    const sheets = this.scene().properties ?? {};
    if (target.kind === 'pipe') {
      // El id es el de la tubería teórica (ver pipeGroups)
      const line = this.groupLines().get(target.id);
      // Solo el nombre de la línea: el diámetro está en su ficha
      if (line) return line.name;
      const names = (this.groupEntities().get(target.id) ?? []).map((id) => sheets[id]?.name ?? id);
      return names.join(' + ') || 'Tubería'; // " · " ya separa capa y handle dentro de un nombre
    }
    const node = this.nodeById().get(target.id);
    if (node) return `Nodo ${node.name}`;
    const c = this.componentById().get(target.id);
    if (!c) return sheets[target.id]?.name ?? target.id;
    // Sin tag, el nombre de la ficha suele ser el mismo símbolo: no se repite; un atributo de nombre (p. ej. POZO_NO) lo identifica
    const named = c.tag ?? Object.entries(c.attributes ?? {}).find(([key, value]) => NAME_ATTRIBUTE.test(key) && value.trim())?.[1].trim();
    return [...new Set([sheets[target.id]?.name ?? c.tag, c.symbolLabel ?? c.symbol ?? c.groupKey, named].filter(Boolean))].join(' · ');
  }

  private click(target: ViewerTarget | null): ViewerClick | null {
    if (!target) return null;
    const describer = this.runDescriber();
    if (target.kind === 'equipment') {
      const node = this.nodeById().get(target.id);
      if (!node) return { kind: 'equipment', id: target.id, entityIds: [target.id] };
      // Elegir una tubería en la ficha del nodo selecciona su tubería teórica
      const details = nodeDetails(node.id, node.name, this.network(), describer);
      const groupOf = this.pipeGroups().groupOf;
      return {
        kind: 'equipment',
        id: target.id,
        entityIds: [target.id],
        node: {
          ...details,
          pipes: details.pipes.map((p) => ({ ...p, runId: groupOf.get(p.runId) ?? p.runId })),
          // Todo lo que hay aguas arriba y aguas abajo del nodo, según el sentido del flujo
          upstream: this.traceSide(`node:${node.id}`, 'up'),
          downstream: this.traceSide(`node:${node.id}`, 'down'),
        },
      };
    }
    // Tubería teórica: sus tuberías 3D, sus extremos hacia afuera y su línea
    const groups = this.pipeGroups();
    const groupRuns = groups.runsOf.get(target.id) ?? [];
    const inGroup = new Set(groupRuns.map((run) => run.id));
    const others = this.network().runs.filter((run) => !inGroup.has(run.id));
    const outer = (groups.endsOf.get(target.id) ?? []).map(({ end }) => describeRunEnd(end, '', others, describer));
    const line = this.groupLines().get(target.id);
    const flow = this.flows().get(target.id);
    return {
      kind: 'pipe',
      id: target.id,
      entityIds: this.groupEntities().get(target.id) ?? [],
      ...(outer.length > 0 ? { ends: [outer[0], outer.length > 1 ? outer.slice(1).join(' · ') : outer[0]] as [string, string] } : {}),
      ...(flow && outer.length === 2
        ? { flow: { from: flow.forward ? outer[0] : outer[1], to: flow.forward ? outer[1] : outer[0], reason: this.flowReason(flow.reason) } }
        : {}),
      ...(line ? { line: { name: line.name, size: line.size, origin: this.lineOrigin(line) } } : {}),
    };
  }

  /**
   * Lo que hay aguas arriba ('up') o aguas abajo ('down') de un punto de la red, con nombres para la ficha y los ids para
   * resaltarlo en 3D. No se sigue más allá de una válvula cerrada.
   */
  private traceSide(start: string, direction: 'up' | 'down'): TraceSide {
    const isClosed = this.isClosed();
    const components = this.componentById();
    const assignment = this.assignment();
    const trace = traceFlow(this.pipeGroups(), this.flows(), start, direction, (point) => {
      const component = point.startsWith('equipment:') ? components.get(point.slice('equipment:'.length)) : undefined;
      return !!component && isClosed(component);
    });
    const groups = this.pipeGroups();
    const pipeName = (groupId: string) => this.groupName(groupId);
    const pointName = (point: string) => this.pointName(point);
    const equipmentIds = trace.points.filter((p) => p.startsWith('equipment:')).map((p) => p.slice('equipment:'.length));
    const isWell = (id: string) => {
      const component = components.get(id);
      return !!component && wellRole(component, figureOf(component, assignment)) === 'source';
    };
    const nodeIds = trace.points.filter((p) => p.startsWith('node:')).map((p) => p.slice('node:'.length));
    return {
      pipes: trace.pipes.map((groupId) => ({ runId: groupId, name: pipeName(groupId), entityIds: this.groupEntities().get(groupId) ?? [] })),
      wells: equipmentIds.filter(isWell).map((id) => pointName(`equipment:${id}`)),
      nodes: nodeIds.map((id) => pointName(`node:${id}`)),
      equipment: equipmentIds.filter((id) => !isWell(id)).map((id) => pointName(`equipment:${id}`)),
      // Los pozos ya tienen su lista: aquí solo los otros extremos (una salida, una válvula cerrada, otro equipo)
      ends: [...new Set(trace.ends.filter((p) => !(p.startsWith('equipment:') && isWell(p.slice('equipment:'.length)))).map(pointName))],
      unknownBorder: trace.unknownBorder,
      // Los nodos están en la capa de equipos (equipment:<id>): se tiñen igual
      highlight: { pipes: trace.pipes, equipment: [...equipmentIds, ...nodeIds] },
      ...(direction === 'up'
        ? {
            // Líneas de flujo: por segmento y luego por pozo, para que queden juntos los pozos del mismo tramo
            flowlines: flowlineRows(groups, this.flows(), trace.pipes, isWell)
              .map((row) => this.flowlineTableRow(row))
              .sort((a, b) => a.segment.localeCompare(b.segment, 'es', { numeric: true }) || a.well.localeCompare(b.well, 'es', { numeric: true })),
          }
        : {}),
    };
  }

  /** Nombre de una tubería teórica: el de su línea rotulada o, si no tiene, el de sus tuberías. */
  private groupName(groupId: string): string {
    const describer = this.runDescriber();
    return this.groupLines().get(groupId)?.name ?? (this.pipeGroups().runsOf.get(groupId) ?? []).map((run) => runName(run.id, describer)).join(' + ');
  }

  /** Nombre corto de un punto de la red: el del atributo de nombre del equipo (p. ej. POZO_NO = "LY-215") o el de su ficha. */
  private pointName(point: string): string {
    const [kind, id] = point.split(':');
    if (kind === 'node') return `Nodo ${this.nodeById().get(id)?.name ?? id}`;
    if (kind === 'equipment') {
      const c = this.componentById().get(id);
      const named = c?.tag ?? Object.entries(c?.attributes ?? {}).find(([key, value]) => NAME_ATTRIBUTE.test(key) && value.trim())?.[1].trim();
      return named ?? this.describe({ kind: 'equipment', id });
    }
    return 'Unión de tuberías';
  }

  /** Fila de la tabla de líneas de flujo, con nombres: el segmento donde desemboca, la línea de flujo y su equipo. */
  private flowlineTableRow(row: FlowlineRow): FlowlineTableRow {
    return {
      segment: row.intoNode ? `— (llega al ${this.pointName(row.intoNode)})` : row.segment ? this.groupName(row.segment) : '— (no se sabe)',
      flowline: this.groupName(row.flowline),
      well: this.pointName(`equipment:${row.wellId}`),
      runId: row.flowline,
      entityIds: this.groupEntities().get(row.flowline) ?? [],
    };
  }

  /**
   * Tabla general de líneas de flujo (de todo el dibujo, no de un nodo): los tipos de equipo 3D conectados a la red y,
   * para los tipos que se elijan, la tubería que sale de cada equipo y el segmento donde desemboca.
   */
  private flowlineTableSource(): FlowlineTableSource {
    const groups = this.pipeGroups();
    const flows = this.flows();
    const assignment = this.assignment();
    const components = this.componentById();
    // Figura de cada equipo en el que termina alguna tubería teórica
    const figureById = new Map<string, string>();
    const wellFigures = new Set<string>();
    groups.endsOf.forEach((ends) =>
      ends.forEach(({ end }) => {
        if (end.kind !== 'equipment' || figureById.has(end.connection.equipmentId)) return;
        const component = components.get(end.connection.equipmentId);
        const figure = component ? figureOf(component, assignment) : null;
        if (!component || !figure) return;
        figureById.set(component.id, figure);
        if (wellRole(component, figure) === 'source') wellFigures.add(figure);
      }),
    );
    const counts = new Map<string, number>();
    figureById.forEach((figure) => counts.set(figure, (counts.get(figure) ?? 0) + 1));
    const allPipes = [...groups.runsOf.keys()];
    return {
      types: [...counts].map(([figure, count]) => ({ figure, count })),
      defaults: [...wellFigures],
      wellFigures: [...wellFigures],
      rows: (figures) => {
        const chosen = new Set(figures);
        return flowlineRows(groups, flows, allPipes, (id) => chosen.has(figureById.get(id) ?? '')).map((row) => this.flowlineTableRow(row));
      },
    };
  }

  /** Cómo se supo el sentido de una tubería, para su ficha. */
  private flowReason(reason: FlowReason): string {
    switch (reason.kind) {
      case 'arrow':
        return 'flecha del plano';
      case 'check':
        return `válvula check (${this.describe({ kind: 'equipment', id: reason.equipmentId })})`;
      case 'plant':
        return 'datos de Plant 3D';
      case 'network': {
        const names = reason.sources.map((id) => this.describe({ kind: 'equipment', id }));
        const from = names.length <= 2 ? names.join(' y ') : `${names.length} pozos`;
        return `deducido por la red (desde ${from})`;
      }
      case 'outlet': {
        const [kind, id] = reason.outlet.split(':');
        const outlet =
          kind === 'node' ? `Nodo ${this.nodeById().get(id)?.name ?? id}` : kind === 'equipment' ? this.describe({ kind: 'equipment', id }) : 'un extremo de la red';
        return `deducido por la red (hacia la salida más cercana: ${outlet})`;
      }
      case 'balance':
        return 'deducido por la red (balance en la unión con las demás tuberías)';
    }
  }

  /** De dónde sale la línea de una tubería: el rótulo del plano, el atributo de un equipo o la vecina a través de un equipo. */
  private lineOrigin(line: RunLine): string {
    if (line.inheritedVia) return `Heredado a través de ${this.describe({ kind: 'equipment', id: line.inheritedVia })}`;
    return line.labels
      .map((l) => (l.ownerIsComponent ? `Atributo de ${this.describe({ kind: 'equipment', id: l.ownerId })}` : `Rótulo del plano (bloque ${l.ownerId})`))
      .join(' · ');
  }

  /** Cómo se nombran las líneas, los nodos y los equipos en las fichas de nodos y tuberías. */
  private runDescriber(): RunDescriber {
    const sheets = this.scene().properties ?? {};
    return {
      entityIdsOf: (runId) => this.runEntities().get(runId) ?? [],
      entityName: (id) => sheets[id]?.name ?? id,
      segmentOf: (runId) => this.runLines().get(runId)?.name ?? null,
      sizeOf: (runId) => this.runLines().get(runId)?.size ?? null,
      nodeName: (id) => this.nodeById().get(id)?.name ?? id,
      equipmentName: (id) => this.describe({ kind: 'equipment', id }),
    };
  }

  private createScene(): void {
    if (typeof WebGL2RenderingContext === 'undefined' || typeof ResizeObserver === 'undefined') {
      this.webglError.set(WEBGL_UNSUPPORTED);
      return;
    }
    try {
      this.view.set(
        new Diagram3dScene(this.canvasHost().nativeElement, {
          onContextLost: () => this.webglError.set(WEBGL_CONTEXT_LOST),
          onTargetClick: (target) => this.targetClick.emit(this.click(target)),
          onTargetHover: (target, x, y) => this.hovered.set(target ? { label: this.describe(target), x, y } : null),
          selectionColor: '#0b57d0',
        }),
      );
    } catch {
      this.webglError.set(WEBGL_UNSUPPORTED);
    }
  }
}

/** Accesorios en línea (válvulas, bridas…) sin losa de concreto: solo los equipos grandes la llevan. */
function withoutInlinePads(layout: DiagramLayout): DiagramLayout {
  const sizes = layout.placements.map((p) => Math.max(p.size.x, p.size.z)).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] ?? 0;
  return {
    ...layout,
    placements: layout.placements.map((p) =>
      p.pad && Math.max(p.size.x, p.size.z) < median * PAD_MIN_RELATIVE_SIZE ? { ...p, pad: null } : p,
    ),
  };
}

function areaOf(placement: EquipmentPlacement): PlanBox {
  const halfX = placement.size.x / 2 + (placement.pad ? PAD_MARGIN : 0);
  const halfZ = placement.size.z / 2 + (placement.pad ? PAD_MARGIN : 0);
  return { minX: placement.position.x - halfX, maxX: placement.position.x + halfX, minZ: placement.position.z - halfZ, maxZ: placement.position.z + halfZ };
}

/** Lo que ocupa el modelo de cada equipo (sin su losa: sobre ella sí puede pasar una tubería). */
function obstaclesOf(placements: EquipmentPlacement[]): BypassObstacle[] {
  return placements.map(({ id, position, size }) => ({
    id,
    box: { minX: position.x - size.x / 2, maxX: position.x + size.x / 2, minZ: position.z - size.z / 2, maxZ: position.z + size.z / 2 },
    bottom: position.y,
    top: position.y + size.y,
  }));
}

/** Equipos a los que llega cada tubería 3D (id del recorrido → ids de equipo). */
function equipmentOfRuns(network: PipeNetwork): (runId: string) => ReadonlySet<string> {
  const byRun = new Map(
    network.runs.map((run) => [
      run.id,
      new Set([run.start, run.end].flatMap((end) => (end.kind === 'equipment' ? [end.connection.equipmentId] : []))),
    ]),
  );
  const none = new Set<string>();
  return (runId) => byRun.get(runId) ?? none;
}

function blockedBy(placements: EquipmentPlacement[]): (x: number, z: number) => boolean {
  const areas = placements.map(areaOf);
  return (x, z) => areas.some((a) => x >= a.minX && x <= a.maxX && z >= a.minZ && z <= a.maxZ);
}

/**
 * Dónde termina cada tubería en su equipo: en una boquilla dibujada, en la del modelo o en una generada; las de señal
 * en la superficie (ver NozzleAnchors).
 */
function routingContext(pxToMeters: number, layout: DiagramLayout, nozzles: NozzleAnchors): RoutingContext {
  const placements = new Map(layout.placements.map((p) => [p.id, p]));
  return {
    pxToMeters,
    pipeHeight: PIPE_CENTER_HEIGHT,
    diameterOf: (strokeWidth) => pipeDiameter(strokeWidth, pxToMeters),
    areaOf: (id) => {
      const placement = placements.get(id);
      return placement ? areaOf(placement) : null;
    },
    anchorFor: (connection, diameter) => nozzles.anchorFor(connection, diameter),
  };
}

/** Pieza de cada unión (te, cruz, colector), del grosor y color de la tubería más gruesa que llega (de SigcoNims). */
function junctionJoints(network: PipeNetwork): PipeJoint[] {
  return network.junctions.map((junction) => {
    const atJunction = (end: PipeRunEnd) => end.kind === 'junction' && end.junctionId === junction.id;
    const runs = network.runs.filter((run) => atJunction(run.start) || atJunction(run.end));
    const directions = runs.flatMap((run) => {
      const first = run.segments[0];
      const last = run.segments[run.segments.length - 1];
      return [
        ...(atJunction(run.start) && first ? [planDirection(first.from, first.type === 'quad' ? first.control : first.to)] : []),
        ...(atJunction(run.end) && last ? [planDirection(last.to, last.type === 'quad' ? last.control : last.from)] : []),
      ].filter((direction): direction is PlanDirection => !!direction);
    });
    const widest = runs.reduce((a, b) => (b.strokeWidth > a.strokeWidth ? b : a), runs[0]);
    // Esquina entre dos tuberías de distinto color: un codo (pieza del grosor del tubo), no una te
    if (junction.elbow) return { point: junction.point, strokeWidth: widest?.strokeWidth ?? 1, color: widest?.color ?? '#000000', elbow: true };
    return { point: junction.point, strokeWidth: widest?.strokeWidth ?? 1, color: widest?.color ?? '#000000', directions };
  });
}

function planDirection(from: DiagramPoint, to: DiagramPoint): PlanDirection | null {
  const x = to.x - from.x;
  const z = to.y - from.y;
  const length = Math.hypot(x, z);
  return length > 1e-6 ? { x: x / length, z: z / length } : null;
}
