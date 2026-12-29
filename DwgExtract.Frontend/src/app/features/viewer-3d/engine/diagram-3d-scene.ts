import {
  DirectionalLight,
  Fog,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  Material,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  NeutralToneMapping,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Texture,
  TOUCH,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { fadeByDistance } from './diagram-3d-label-model';
import { CameraFit, computeCameraFit, DEFAULT_DIAGRAM_BOUNDS, DiagramBounds, Vec3 } from './diagram-3d-camera';
import { createGravelGround, createSkyEnvironment, GravelGround, sunDirection } from './diagram-3d-environment';
import { applyPaint, applySelectionTint, clearSelectionTint, isClick, pickTarget, sameTarget, SceneTarget } from './diagram-3d-selection';
import { drawHtmlLayer } from './diagram-3d-snapshot';

export type SceneLayer = 'overlay' | 'equipment' | 'pipes' | 'flow' | 'labels' | 'environment';

/** Tinte de riesgo: más intenso que el de selección, para que el color de la alarma se lea en tuberías metálicas. */
const RISK_TINT_INTENSITY = 0.9;

export interface Diagram3dSceneOptions {
  /** El navegador descartó el contexto WebGL (poca memoria de video, driver reiniciado...). */
  onContextLost?: () => void;
  /** Clic (no arrastre) sobre un equipo (o su losa) o una tubería; null = clic en otra parte (suelo, cielo). */
  onTargetClick?: (target: SceneTarget | null) => void;
  /** Equipo o tubería bajo el puntero (null = ninguno), con la posición del puntero dentro del canvas. */
  onTargetHover?: (target: SceneTarget | null, x: number, y: number) => void;
  /** Nivel de zoom cambiado por la cámara (rueda del ratón, gestos o slider). */
  onZoomChange?: (zoomPercent: number) => void;
  /** Color del tinte de selección. */
  selectionColor?: string;
}

const CAMERA_FOV = 45;
/** Elevación de la cámara en la vista inclinada y en la vista desde arriba (a 90° exactos la vista queda sin orientación). */
const DEFAULT_ELEVATION = 37;
const TOP_VIEW_ELEVATION = 89.9;
/** Margen del área de sombra alrededor del diagrama: el mayor entre este mínimo (m) y la fracción del lado mayor. */
const SHADOW_MIN_PADDING = 10;
const SHADOW_PADDING_RATIO = 0.2;
/** No deja que la cámara llegue a ras de suelo ni lo atraviese. */
const MAX_POLAR_ANGLE = Math.PI / 2 - 0.05;
/**
 * Alcances relativos a la distancia del encuadre (d), el mayor entre el inclinado y el desde arriba para el tamaño
 * actual del canvas. La cámara se aleja hasta 2.5·d y el diagrama queda siempre antes de que empiece la bruma (3·d);
 * la bruma tapa el borde del suelo (15·d) antes del plano lejano.
 */
const MAX_DISTANCE_FACTOR = 2.5;
const FOG_NEAR_FACTOR = 3;
const FOG_FAR_FACTOR = 11;
const GROUND_HALF_SIZE_FACTOR = 15;
const CAMERA_FAR_FACTOR = 20;
/** Color de la bruma: el del cielo cerca del horizonte, para que el suelo se funda con él. */
const HORIZON_COLOR = 0xcfdae4;

/**
 * Escena de three.js de la vista 3D (sin Angular). 1 unidad = 1 metro; el piso es el plano XZ y la altura es Y.
 * Solo dibuja cuando algo cambia (controles, tamaño, contenido), no en un ciclo continuo.
 */
export class Diagram3dScene {
  private readonly renderer: WebGLRenderer;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(CAMERA_FOV, 1, 0.1, 5000);
  private readonly controls: OrbitControls;
  private readonly sun = new DirectionalLight(0xfff4e5, 2.6);
  private readonly ground: Mesh<PlaneGeometry, MeshStandardMaterial>;
  private readonly gravel: GravelGround;
  private readonly skyTexture: Texture;
  private readonly resizeObserver: ResizeObserver;
  private readonly onContextLostHandler: (event: Event) => void;
  /** Capas que se reemplazan completas cuando cambia el diagrama: esquema 2D, equipos y tuberías. */
  private readonly layers = new Map<SceneLayer, Object3D>();

  private bounds: DiagramBounds = DEFAULT_DIAGRAM_BOUNDS;
  private topView = false;
  private frameId = 0;
  private disposed = false;

  private readonly raycaster = new Raycaster();
  private readonly pointerHandlers: [keyof HTMLElementEventMap, (event: PointerEvent) => void][];
  private pointerDownAt: { x: number; y: number } | null = null;
  private hoverFrameId = 0;
  private hoverPointer: { x: number; y: number } | null = null;
  private hovered: SceneTarget | null = null;
  private selected: SceneTarget | null = null;
  private flightAnimation: {
    startTarget: Vector3;
    endTarget: Vector3;
    startPos: Vector3;
    endPos: Vector3;
    startTime: number;
    duration: number;
  } | null = null;
  private flightFrameId = 0;
  private readonly wheelHandler = () => this.cancelFlight();
  /** Color de riesgo (alarma) de cada equipo y de cada tubería; vacíos con los riesgos ocultos. */
  private riskEquipment = new Map<string, string>();
  private riskPipes = new Map<string, string>();
  private paintedPipes = new Map<string, string>();

  constructor(private readonly container: HTMLElement, private readonly options: Diagram3dSceneOptions = {}) {
    // Lanza si el navegador no puede crear el contexto WebGL; el componente muestra el aviso
    this.renderer = new WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    // Neutral conserva el tono y la saturación de los colores (ACES los lava hacia el gris)
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Etiquetas HTML (nombres, tarjetas de valores, textos) encima del canvas; solo sus elementos tocables reciben el puntero
    this.labelRenderer = new CSS2DRenderer();
    Object.assign(this.labelRenderer.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', overflow: 'hidden' });
    container.appendChild(this.labelRenderer.domElement);

    this.onContextLostHandler = (event: Event) => {
      event.preventDefault();
      options.onContextLost?.();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostHandler);

    // Cielo de fondo y luz ambiental de los materiales; la bruma funde el suelo lejano con el horizonte
    this.skyTexture = createSkyEnvironment(this.renderer);
    this.scene.background = this.skyTexture;
    this.scene.environment = this.skyTexture;
    this.scene.environmentIntensity = 0.6;
    this.scene.fog = new Fog(HORIZON_COLOR, 100, 1000);

    this.scene.add(new HemisphereLight(0xf4f8ff, 0x8d8f7a, 0.35));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    // Desplaza la sombra a lo largo de la normal: evita las manchas de una superficie que se sombrea a sí misma
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    this.gravel = createGravelGround(this.renderer.capabilities.getMaxAnisotropy());
    this.ground = new Mesh(new PlaneGeometry(1, 1), this.gravel.material);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = MAX_POLAR_ANGLE;
    this.controls.minDistance = 1;
    this.controls.addEventListener('change', () => {
      this.requestRender();
      this.options.onZoomChange?.(this.getZoomPercent());
    });

    // Selección: un clic es soltar cerca de donde se presionó (si no, fue un giro o desplazamiento de la cámara)
    this.pointerHandlers = [
      [
        'pointerdown',
        (event) => {
          this.cancelFlight();
          this.pointerDownAt = event.button === 0 ? this.canvasPoint(event) : null;
        },
      ],
      ['pointerup', (event) => this.onPointerUp(event)],
      ['pointermove', (event) => this.scheduleHover(this.canvasPoint(event))],
      ['pointerleave', () => this.scheduleHover(null)],
    ];
    this.pointerHandlers.forEach(([type, handler]) => this.renderer.domElement.addEventListener(type, handler as EventListener));
    this.renderer.domElement.addEventListener('wheel', this.wheelHandler, { passive: true });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.setDiagramBounds(DEFAULT_DIAGRAM_BOUNDS);
  }

  /** Ajusta la sombra al rectángulo del diagrama y encuadra la cámara (el suelo y la bruma siguen al encuadre). */
  setDiagramBounds(bounds: DiagramBounds): void {
    if (this.disposed) return;
    this.bounds = bounds;

    const width = bounds.maxX - bounds.minX;
    const depth = bounds.maxZ - bounds.minZ;
    const padding = Math.max(SHADOW_MIN_PADDING, Math.max(width, depth) * SHADOW_PADDING_RATIO);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;

    // Sol en la misma dirección que el del cielo, con su área de sombra cubriendo todo el diagrama
    const radius = Math.hypot(width, depth) / 2 + padding;
    const sun = sunDirection().multiplyScalar(radius * 1.5);
    this.sun.position.set(centerX + sun.x, sun.y, centerZ + sun.z);
    this.sun.target.position.set(centerX, 0, centerZ);
    const shadowCamera = this.sun.shadow.camera;
    shadowCamera.left = -radius;
    shadowCamera.right = radius;
    shadowCamera.top = radius;
    shadowCamera.bottom = -radius;
    shadowCamera.near = 0.5;
    shadowCamera.far = radius * 4;
    shadowCamera.updateProjectionMatrix();

    this.resetView();
  }

  /** Reemplaza una capa (liberando la anterior); null la quita. */
  setLayer(layer: SceneLayer, content: Object3D | null, visible = true): void {
    if (this.disposed) return;
    const previous = this.layers.get(layer);
    if (previous) {
      this.scene.remove(previous);
      this.disposeObject(previous);
      this.layers.delete(layer);
    }
    if (content) {
      content.visible = visible;
      this.scene.add(content);
      this.layers.set(layer, content);
    }
    // Los equipos y tuberías se rearman al cambiar la escala: se vuelven a teñir la selección y los riesgos
    if (layer === 'equipment' || layer === 'pipes') this.applyTints();
    this.requestRender();
  }

  /** Tiñe el equipo o la tubería indicada (y quita el tinte del anterior); null quita la selección. */
  setSelection(target: SceneTarget | null): void {
    if (this.disposed || sameTarget(target, this.selected)) return;
    this.selected = target;
    this.applyTints();
    this.requestRender();
  }

  /** Colores de riesgo por equipo y por tubería (vacíos = riesgos ocultos). La selección tiene prioridad sobre el riesgo. */
  setRiskColors(equipment: Map<string, string>, pipes: Map<string, string>): void {
    if (this.disposed) return;
    this.riskEquipment = equipment;
    this.riskPipes = pipes;
    this.applyTints();
    this.requestRender();
  }

  /**
   * Tuberías pintadas de un color liso (p. ej. las que quedan sin flujo en una simulación, en gris). La selección y el
   * color de riesgo tienen prioridad.
   */
  setPipePaint(pipes: Map<string, string>): void {
    if (this.disposed) return;
    this.paintedPipes = pipes;
    this.applyTints();
    this.requestRender();
  }

  /** Área de proceso (grava dentro, pasto afuera) y camino que sale del portón; null quita ambos. */
  setSite(area: Parameters<GravelGround['setSite']>[0], road: Parameters<GravelGround['setSite']>[1]): void {
    if (this.disposed) return;
    this.gravel.setSite(area, road);
    this.requestRender();
  }

  setLayerVisible(layer: SceneLayer, visible: boolean): void {
    const content = this.layers.get(layer);
    if (!content || content.visible === visible) return;
    content.visible = visible;
    this.requestRender();
  }

  /** Máximo filtrado anisotrópico de la tarjeta gráfica, para las texturas que se crean fuera de la escena. */
  get maxAnisotropy(): number {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  /** Vuelve al encuadre inicial del diagrama: inclinado o, en la vista desde arriba, de planta. */
  resetView(): void {
    if (this.disposed) return;
    this.cancelFlight();
    const fit = computeCameraFit(this.bounds, CAMERA_FOV, this.camera.aspect, this.topView ? TOP_VIEW_ELEVATION : DEFAULT_ELEVATION);
    this.camera.position.set(fit.position.x, fit.position.y, fit.position.z);
    this.controls.target.set(fit.target.x, fit.target.y, fit.target.z);
    this.fitLimits();
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  /**
   * Vista desde arriba (de planta, con la parte de arriba del 2D arriba en pantalla): sin giro, y arrastrar con el clic
   * izquierdo o con un dedo mueve el plano como un mapa. Al salir vuelve a la vista inclinada.
   */
  setTopView(top: boolean): void {
    if (this.disposed || top === this.topView) return;
    this.topView = top;
    this.controls.enableRotate = !top;
    this.controls.mouseButtons.LEFT = top ? MOUSE.PAN : MOUSE.ROTATE;
    this.controls.touches.ONE = top ? TOUCH.PAN : TOUCH.ROTATE;
    this.resetView();
  }

  /**
   * Rota la cámara en órbita alrededor del objetivo actual (arriba, abajo, izquierda, derecha).
   * En vista cenital (topView), el giro está desactivado.
   */
  rotateCamera(direction: 'up' | 'down' | 'left' | 'right', stepRad = (12 * Math.PI) / 180): void {
    if (this.disposed || this.topView) return;
    const offset = new Vector3().subVectors(this.camera.position, this.controls.target);
    const radius = offset.length();
    if (radius < 1e-4) return;

    if (direction === 'left' || direction === 'right') {
      const angle = direction === 'left' ? stepRad : -stepRad;
      offset.applyAxisAngle(new Vector3(0, 1, 0), angle);
    } else {
      const currentPolar = Math.acos(Math.max(-1, Math.min(1, offset.y / radius)));
      const delta = direction === 'up' ? -stepRad : stepRad;
      const newPolar = Math.max(0.08, Math.min(MAX_POLAR_ANGLE, currentPolar + delta));
      const azimuth = Math.atan2(offset.x, offset.z);
      const horizontalRadius = radius * Math.sin(newPolar);
      offset.set(horizontalRadius * Math.sin(azimuth), radius * Math.cos(newPolar), horizontalRadius * Math.cos(azimuth));
    }

    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Desplaza la cámara y el objetivo en el plano de vista (arriba/adelante, abajo/atrás, izquierda, derecha).
   */
  panCamera(direction: 'up' | 'down' | 'left' | 'right', distanceMeters?: number): void {
    if (this.disposed) return;
    const d = this.camera.position.distanceTo(this.controls.target);
    const step = distanceMeters ?? Math.max(1, d * 0.08);

    const forward = new Vector3().subVectors(this.controls.target, this.camera.position);
    forward.y = 0;
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
    else forward.normalize();

    const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize();
    const delta = new Vector3();

    if (direction === 'up') delta.copy(forward).multiplyScalar(step);
    else if (direction === 'down') delta.copy(forward).multiplyScalar(-step);
    else if (direction === 'left') delta.copy(right).multiplyScalar(-step);
    else if (direction === 'right') delta.copy(right).multiplyScalar(step);

    this.camera.position.add(delta);
    this.controls.target.add(delta);
    this.controls.update();
    this.requestRender();
  }

  /** Restablece la rotación hacia la vista frontal inclinada conservando la distancia y el objetivo actual. */
  resetRotation(): void {
    if (this.disposed || this.topView) return;
    const elevation = (DEFAULT_ELEVATION * Math.PI) / 180;
    const d = Math.max(this.controls.minDistance, this.camera.position.distanceTo(this.controls.target));
    this.camera.position.set(
      this.controls.target.x,
      this.controls.target.y + d * Math.sin(elevation),
      this.controls.target.z + d * Math.cos(elevation),
    );
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this.requestRender();
  }

  /** Re-centra el objetivo de la cámara en el centro geométrico del diagrama. */
  recenterTarget(): void {
    if (this.disposed) return;
    const centerX = (this.bounds.minX + this.bounds.maxX) / 2;
    const centerZ = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const delta = new Vector3(centerX - this.controls.target.x, -this.controls.target.y, centerZ - this.controls.target.z);
    this.camera.position.add(delta);
    this.controls.target.add(delta);
    this.controls.update();
    this.requestRender();
  }

  /** Retorna el nivel de zoom actual como porcentaje (0: alejado al máximo, 100: acercado al máximo). */
  getZoomPercent(): number {
    const minD = Math.max(0.5, this.controls.minDistance);
    const maxD = Math.max(minD + 1, this.controls.maxDistance);
    const d = Math.max(minD, Math.min(maxD, this.camera.position.distanceTo(this.controls.target)));
    const percent = Math.round((100 * Math.log(maxD / d)) / Math.log(maxD / minD));
    return Math.max(0, Math.min(100, percent));
  }

  /** Ajusta el nivel de zoom de la cámara entre 0 y 100. */
  setZoomPercent(percent: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(100, percent));
    const minD = Math.max(0.5, this.controls.minDistance);
    const maxD = Math.max(minD + 1, this.controls.maxDistance);
    const t = clamped / 100;
    const newDistance = maxD * Math.pow(minD / maxD, t);

    const dir = new Vector3().subVectors(this.camera.position, this.controls.target);
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 1);
    dir.normalize();

    this.camera.position.copy(this.controls.target).addScaledVector(dir, newDistance);
    this.controls.update();
    this.requestRender();
  }

  /**
   * Desplaza y encuadra la cámara suavemente sobre un punto objetivo (equipo u objeto),
   * adaptando la distancia al tamaño del elemento y manteniendo una perspectiva óptima.
   */
  focusOnTarget(center: Vec3, size: Vec3, animate = true): void {
    if (this.disposed) return;

    const target = new Vector3(center.x, center.y, center.z);
    const maxDim = Math.max(size.x, size.y, size.z, 1.5);
    // Distancia proporcional al tamaño para encuadrarlo cómodamente con el FOV de 45°
    const desiredDistance = Math.max(7, Math.min(32, maxDim * 2.5 + 3));

    let cameraPos: Vector3;
    if (this.topView) {
      cameraPos = new Vector3(target.x, desiredDistance, target.z + 0.001);
    } else {
      const dir = new Vector3().subVectors(this.camera.position, this.controls.target);
      if (dir.lengthSq() < 1e-4) {
        const elevation = (DEFAULT_ELEVATION * Math.PI) / 180;
        dir.set(0, Math.sin(elevation), Math.cos(elevation));
      } else {
        dir.normalize();
        // Garantizar una elevación cómoda si la cámara estaba muy rasante
        if (dir.y < 0.35) {
          dir.y = 0.45;
          dir.normalize();
        }
      }
      cameraPos = target.clone().addScaledVector(dir, desiredDistance);
      if (cameraPos.y < target.y + 1) {
        cameraPos.y = target.y + 1;
      }
    }

    if (!animate) {
      this.cancelFlight();
      this.controls.target.copy(target);
      this.camera.position.copy(cameraPos);
      this.controls.update();
      this.requestRender();
      this.options.onZoomChange?.(this.getZoomPercent());
      return;
    }

    this.startFlight(target, cameraPos);
  }

  /** Cancela cualquier animación de vuelo de cámara en curso. */
  private cancelFlight(): void {
    if (this.flightFrameId) {
      cancelAnimationFrame(this.flightFrameId);
      this.flightFrameId = 0;
    }
    this.flightAnimation = null;
  }

  /** Inicia una transición suave de la cámara y su objetivo hacia las posiciones indicadas. */
  private startFlight(endTarget: Vector3, endPos: Vector3, duration = 650): void {
    this.cancelFlight();
    const startTarget = this.controls.target.clone();
    const startPos = this.camera.position.clone();

    if (startTarget.distanceTo(endTarget) < 0.05 && startPos.distanceTo(endPos) < 0.05) {
      this.controls.target.copy(endTarget);
      this.camera.position.copy(endPos);
      this.controls.update();
      this.requestRender();
      this.options.onZoomChange?.(this.getZoomPercent());
      return;
    }

    this.flightAnimation = {
      startTarget,
      endTarget,
      startPos,
      endPos,
      startTime: performance.now(),
      duration,
    };
    this.flightFrameId = requestAnimationFrame(this.animateFlight);
  }

  private animateFlight = (): void => {
    if (!this.flightAnimation || this.disposed) return;
    const now = performance.now();
    const elapsed = now - this.flightAnimation.startTime;
    const t = Math.min(1, elapsed / this.flightAnimation.duration);
    // Aceleración y desaceleración cúbica suave (cubic easeInOut)
    const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    this.controls.target.lerpVectors(this.flightAnimation.startTarget, this.flightAnimation.endTarget, ease);
    this.camera.position.lerpVectors(this.flightAnimation.startPos, this.flightAnimation.endPos, ease);
    this.controls.update();
    this.requestRender();

    if (t < 1) {
      this.flightFrameId = requestAnimationFrame(this.animateFlight);
    } else {
      this.controls.target.copy(this.flightAnimation.endTarget);
      this.camera.position.copy(this.flightAnimation.endPos);
      this.controls.update();
      this.flightAnimation = null;
      this.flightFrameId = 0;
      this.options.onZoomChange?.(this.getZoomPercent());
      this.requestRender();
    }
  };

  /**
   * Imagen de lo que se ve en este momento: la escena y, si están visibles, las etiquetas, a la resolución del canvas.
   * Se dibuja en el acto: el canvas de WebGL solo conserva la imagen hasta que el navegador la muestra.
   */
  capture(): HTMLCanvasElement {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.renderFrame();
    const source = this.renderer.domElement;
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(source, 0, 0);
    if (this.layers.get('labels')?.visible && source.clientWidth) {
      const ratio = source.width / source.clientWidth;
      context.scale(ratio, ratio);
      drawHtmlLayer(context, this.labelRenderer.domElement);
    }
    return canvas;
  }

  /** Pide dibujar un cuadro; varias peticiones en el mismo cuadro se juntan en una. */
  requestRender(): void {
    if (this.disposed || this.frameId) return;
    this.frameId = requestAnimationFrame(() => this.renderFrame());
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelFlight();
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    if (this.hoverFrameId) cancelAnimationFrame(this.hoverFrameId);
    this.pointerHandlers.forEach(([type, handler]) => this.renderer.domElement.removeEventListener(type, handler as EventListener));
    this.renderer.domElement.removeEventListener('wheel', this.wheelHandler);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.disposeObject(this.scene);
    this.gravel.macroMap.dispose();
    this.skyTexture.dispose();
    // Se quita el aviso antes de forzar la pérdida del contexto: aquí es intencional, no un error
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostHandler);
    this.renderer.dispose();
    // Libera el contexto de inmediato: el navegador admite pocos a la vez y se crea uno cada vez que se abre la vista 3D
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }

  /**
   * Alejamiento máximo, planos de la cámara, suelo y bruma según el encuadre más exigente (inclinado o desde arriba)
   * para el tamaño actual del canvas: el diagrama completo siempre cabe, también al pasar a pantalla completa o al
   * achicar la ventana. No mueve la cámara.
   */
  private fitLimits(): void {
    const inclined = computeCameraFit(this.bounds, CAMERA_FOV, this.camera.aspect, DEFAULT_ELEVATION);
    const top = computeCameraFit(this.bounds, CAMERA_FOV, this.camera.aspect, TOP_VIEW_ELEVATION);
    const reach = top.distance > inclined.distance ? top : inclined;
    this.camera.near = Math.max(0.05, reach.distance / 1000);
    this.camera.far = reach.distance * CAMERA_FAR_FACTOR;
    this.controls.maxDistance = reach.distance * MAX_DISTANCE_FACTOR;
    this.fitEnvironment(reach);
  }

  /** Suelo hasta casi el horizonte y bruma según el tamaño del encuadre, para que nunca se vea el borde del suelo. */
  private fitEnvironment(fit: CameraFit): void {
    const groundSize = fit.distance * GROUND_HALF_SIZE_FACTOR * 2;
    // Plano de 1×1 rotado sobre X: su eje y local queda sobre -z, por eso la profundidad va en scale.y
    this.ground.scale.set(groundSize, groundSize, 1);
    this.ground.position.set(fit.target.x, 0, fit.target.z);
    this.gravel.setGroundSize(groundSize);

    const fog = this.scene.fog as Fog;
    fog.near = fit.distance * FOG_NEAR_FACTOR;
    fog.far = fit.distance * FOG_FAR_FACTOR;
  }

  private onPointerUp(event: PointerEvent): void {
    const down = this.pointerDownAt;
    this.pointerDownAt = null;
    if (!down || event.button !== 0) return;
    const up = this.canvasPoint(event);
    if (!isClick(down, up)) return;
    this.options.onTargetClick?.(this.pickAt(up));
  }

  /** Lo que hay bajo el puntero se busca una vez por cuadro, no en cada movimiento del mouse. */
  private scheduleHover(point: { x: number; y: number } | null): void {
    this.hoverPointer = point;
    if (this.hoverFrameId || this.disposed) return;
    this.hoverFrameId = requestAnimationFrame(() => {
      this.hoverFrameId = 0;
      const pointer = this.hoverPointer;
      const target = pointer ? this.pickAt(pointer) : null;
      this.renderer.domElement.style.cursor = target ? 'pointer' : '';
      if (!sameTarget(target, this.hovered) || target) {
        this.hovered = target;
        this.options.onTargetHover?.(target, pointer?.x ?? 0, pointer?.y ?? 0);
      }
    });
  }

  private pickAt(point: { x: number; y: number }): SceneTarget | null {
    const canvas = this.renderer.domElement;
    const ndc = new Vector2((point.x / canvas.clientWidth) * 2 - 1, -(point.y / canvas.clientHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return pickTarget(this.raycaster, this.layers.get('equipment'), this.layers.get('pipes'));
  }

  private canvasPoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  /**
   * Tiñe equipos y tuberías: lo seleccionado con el color de selección y, si los riesgos están visibles, cada equipo y
   * tubería con alarma con su color. Se quita antes el tinte anterior de todos.
   */
  private applyTints(): void {
    const selectionColor = this.options.selectionColor ?? '#0014dc';
    const selected = (kind: SceneTarget['kind'], id: string) => this.selected?.kind === kind && this.selected.id === id;
    this.layers.get('equipment')?.children.forEach((equipment) => {
      const id = equipment.userData['equipmentId'] as string | undefined;
      if (!id || !equipment.name.startsWith('equipment:')) return;
      clearSelectionTint(equipment);
      if (selected('equipment', id)) applySelectionTint(equipment, selectionColor);
      else if (this.riskEquipment.has(id)) applySelectionTint(equipment, this.riskEquipment.get(id)!, RISK_TINT_INTENSITY);
    });
    this.layers.get('pipes')?.children.forEach((pipe) => {
      const id = pipe.userData['pipeId'] as string | undefined;
      if (!id) return;
      clearSelectionTint(pipe);
      // Tubería metálica: el tinte necesita la intensidad del de riesgo para leerse
      if (selected('pipe', id)) applySelectionTint(pipe, selectionColor, RISK_TINT_INTENSITY);
      else if (this.riskPipes.has(id)) applySelectionTint(pipe, this.riskPipes.get(id)!, RISK_TINT_INTENSITY);
      else if (this.paintedPipes.has(id)) applyPaint(pipe, this.paintedPipes.get(id)!);
    });
  }

  private renderFrame(): void {
    this.frameId = 0;
    // Con inercia, update() vuelve a emitir 'change' mientras la cámara se mueve, lo que pide el siguiente cuadro
    this.controls.update();
    this.fadeLabels();
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
  }

  /** Tarjetas y textos se atenúan al alejarse la cámara para no saturar la vista general. */
  private fadeLabels(): void {
    const labels = this.layers.get('labels');
    if (!labels?.visible) return;
    const position = new Vector3();
    labels.children.forEach((label) => {
      const fade = label.userData['fade'] as { start: number; end: number } | undefined;
      if (!fade) return;
      const opacity = fadeByDistance(this.camera.position.distanceTo(label.getWorldPosition(position)), fade.start, fade.end);
      if (label instanceof CSS2DObject) {
        label.element.style.opacity = String(opacity);
        label.element.style.visibility = opacity > 0 ? 'visible' : 'hidden';
      } else {
        const material = (label as Line).material as LineBasicMaterial;
        material.opacity = 0.7 * opacity;
        label.visible = opacity > 0;
      }
    });
  }

  private resize(): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;
    this.renderer.setSize(width, height, false);
    this.labelRenderer.setSize(width, height);
    this.camera.aspect = width / height;
    this.fitLimits();
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private disposeObject(root: Object3D): void {
    root.traverse((object) => {
      // Al quitar el grupo, three solo avisa al grupo: el elemento HTML de cada etiqueta se quita aquí
      if (object instanceof CSS2DObject) object.element.remove();
      const { geometry, material } = object as Partial<Mesh>;
      geometry?.dispose();
      const materials = Array.isArray(material) ? material : material ? [material] : [];
      materials.forEach((mat: Material) => {
        Object.values(mat).forEach((value) => {
          if (value instanceof Texture) value.dispose();
        });
        mat.dispose();
      });
    });
  }
}
