import {
  CanvasTexture,
  MeshStandardMaterial,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

/** Metros de suelo que cubre una repetición de la textura de grava. */
export const GRAVEL_TILE_METERS = 3;

/** Posición del sol (grados): elevación sobre el horizonte y azimut desde +z (frente del diagrama) hacia +x. */
const SUN_ELEVATION = 42;
const SUN_AZIMUTH = 215;

/** Dirección unitaria hacia el sol; la usan el cielo y la luz direccional para que las sombras coincidan con él. */
export function sunDirection(): Vector3 {
  const phi = ((90 - SUN_ELEVATION) * Math.PI) / 180;
  const theta = (SUN_AZIMUTH * Math.PI) / 180;
  return new Vector3().setFromSphericalCoords(1, phi, theta);
}

/**
 * Cielo procedural (dispersión atmosférica de three) convertido en un mapa de entorno: sirve de fondo y de luz
 * ambiental para los materiales PBR. Al ser una textura y no una caja en la escena, no lo recorta el plano lejano de la cámara.
 */
export function createSkyEnvironment(renderer: WebGLRenderer): Texture {
  const sky = new Sky();
  sky.scale.setScalar(50);
  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 2.5;
  uniforms['rayleigh'].value = 2.5;
  uniforms['mieCoefficient'].value = 0.003;
  uniforms['mieDirectionalG'].value = 0.8;
  uniforms['sunPosition'].value.copy(sunDirection());

  const skyScene = new Scene();
  skyScene.add(sky);
  const pmrem = new PMREMGenerator(renderer);
  const texture = pmrem.fromScene(skyScene, 0, 0.1, 100).texture;
  pmrem.dispose();
  sky.geometry.dispose();
  sky.material.dispose();
  return texture;
}

export interface GravelGround {
  material: MeshStandardMaterial;
  /** Va en un uniform del shader, no en una propiedad del material: hay que liberarla aparte. */
  macroMap: CanvasTexture;
  /** Ajusta la repetición de las texturas al tamaño del plano del suelo (m). */
  setGroundSize(size: number): void;
  /**
   * Área de proceso (grava) y camino de tierra que sale del portón hacia +z; afuera, pasto seco. null: todo es grava.
   */
  setSite(area: { minX: number; maxX: number; minZ: number; maxZ: number } | null, road: { x: number; z: number; halfWidth: number } | null): void;
}

/** Sin área de proceso, la grava cubre todo el suelo. */
const NO_SITE = new Vector4(-1e6, -1e6, 1e6, 1e6);

const GRAVEL_SIZE = 1024;
const GRAVEL_BASE = '#a8977e';
const GRAVEL_PALETTE = ['#8c7b66', '#a5937a', '#bcab92', '#7a6c5b', '#c9baa3', '#988670', '#6b5e4f', '#b0a089', '#d2c5b0', '#857a6e'];
const GRAVEL_PEBBLES = 9000;
const MACRO_SIZE = 512;
/** Metros que cubre cada una de las dos capas de manchas grandes; números primos entre sí para que no coincidan sus repeticiones. */
const MACRO_TILES_METERS = [41, 137];

/** Lienzos de la grava: se generan una sola vez por sesión (son deterministas) y cada escena crea sus texturas a partir de ellos. */
let gravelCanvases: { color: HTMLCanvasElement; height: HTMLCanvasElement; macro: HTMLCanvasElement } | null = null;

/**
 * Material del suelo de grava: el detalle (piedras y relieve) se repite cada GRAVEL_TILE_METERS y encima se
 * multiplican dos capas de manchas grandes, que dan variación vista de lejos y ocultan la repetición.
 */
export function createGravelGround(maxAnisotropy: number): GravelGround {
  gravelCanvases ??= drawGravelCanvases();
  const map = toRepeatingTexture(gravelCanvases.color, maxAnisotropy);
  map.colorSpace = SRGBColorSpace;
  const bumpMap = toRepeatingTexture(gravelCanvases.height, maxAnisotropy);
  const macroMap = toRepeatingTexture(gravelCanvases.macro, maxAnisotropy);

  // El suelo se empuja hacia atrás unas pocas unidades del búfer de profundidad: los trazos planos que van a centímetros
  // sobre él (líneas sueltas, siluetas) no pelean con la grava (z-fighting, trazos que se ven punteados) aunque el plano
  // mida kilómetros y la resolución de profundidad sea de decímetros. polygonOffset escala con esa resolución, así que
  // vale para cualquier tamaño de dibujo.
  const material = new MeshStandardMaterial({
    map,
    bumpMap,
    bumpScale: 1.5,
    roughness: 1,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });
  // Área de proceso (minX, minZ, maxX, maxZ) y camino (x del eje, z de inicio, medio ancho; medio ancho 0 = sin camino)
  const siteArea = { value: NO_SITE.clone() };
  const siteRoad = { value: new Vector3(0, 0, 0) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms['macroMap'] = { value: macroMap };
    shader.uniforms['macroScales'] = {
      value: new Vector2(GRAVEL_TILE_METERS / MACRO_TILES_METERS[0], GRAVEL_TILE_METERS / MACRO_TILES_METERS[1]),
    };
    shader.uniforms['siteArea'] = siteArea;
    shader.uniforms['siteRoad'] = siteRoad;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGroundXZ;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGroundXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    // vMapUv ya viene multiplicado por la repetición del detalle; escalarlo da las coordenadas de las manchas
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D macroMap;\nuniform vec2 macroScales;\nuniform vec4 siteArea;\nuniform vec3 siteRoad;\nvarying vec2 vGroundXZ;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float macroA = texture2D(macroMap, vMapUv * macroScales.x).r;
        float macroB = texture2D(macroMap, vMapUv * macroScales.y + 0.37).r;
        diffuseColor.rgb *= mix(0.7, 1.2, macroA) * mix(0.85, 1.12, macroB);
        // Fuera del área de proceso, pasto seco (con el grano de la grava como textura) y el camino de tierra
        vec2 outsideBy = max(siteArea.xy - vGroundXZ, vGroundXZ - siteArea.zw);
        float outside = smoothstep(0.0, 1.5, length(max(outsideBy, 0.0)));
        float grain = dot(diffuseColor.rgb, vec3(0.333));
        // Pasto verde con manchas de pasto seco (siguen las manchas grandes, así no se nota la repetición)
        vec3 greenGrass = vec3(0.16, 0.17, 0.07);
        vec3 dryGrass = vec3(0.27, 0.22, 0.10);
        vec3 grass = mix(greenGrass, dryGrass, smoothstep(0.45, 0.8, macroA)) * (0.55 + 1.6 * grain) * mix(0.75, 1.2, macroB);
        vec3 dirt = vec3(0.24, 0.17, 0.10) * (0.7 + 1.1 * grain);
        float road = siteRoad.z > 0.0
          ? (1.0 - smoothstep(siteRoad.z - 0.8, siteRoad.z + 0.8, abs(vGroundXZ.x - siteRoad.x))) * step(siteRoad.y - 0.5, vGroundXZ.y)
          : 0.0;
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(grass, dirt, road), outside);`,
      );
  };

  return {
    material,
    macroMap,
    setGroundSize: (size: number) => {
      const repeat = size / GRAVEL_TILE_METERS;
      map.repeat.set(repeat, repeat);
      bumpMap.repeat.set(repeat, repeat);
    },
    setSite: (area, road) => {
      siteArea.value.copy(area ? new Vector4(area.minX, area.minZ, area.maxX, area.maxZ) : NO_SITE);
      siteRoad.value.set(road?.x ?? 0, road?.z ?? 0, road?.halfWidth ?? 0);
    },
  };
}

/** Metros de concreto que cubre una repetición de su textura (las losas ajustan sus coordenadas de textura a esto). */
export const CONCRETE_TILE_METERS = 2;
const CONCRETE_SIZE = 512;

let concreteCanvas: HTMLCanvasElement | null = null;

/** Concreto gris claro con poros y agregado fino; las losas lo comparten (cada una escala sus coordenadas de textura). */
export function createConcreteMaterial(maxAnisotropy: number): MeshStandardMaterial {
  concreteCanvas ??= drawConcreteCanvas();
  const map = toRepeatingTexture(concreteCanvas, maxAnisotropy);
  map.colorSpace = SRGBColorSpace;
  return new MeshStandardMaterial({ map, roughness: 0.9, metalness: 0 });
}

function drawConcreteCanvas(): HTMLCanvasElement {
  const random = mulberry32(6552);
  const between = (min: number, max: number) => min + random() * (max - min);
  const canvas = createCanvas(CONCRETE_SIZE);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#a19d95';
  ctx.fillRect(0, 0, CONCRETE_SIZE, CONCRETE_SIZE);

  // Manchas de humedad y desgaste
  for (let i = 0; i < 40; i++) {
    const x = random() * CONCRETE_SIZE;
    const y = random() * CONCRETE_SIZE;
    const r = between(30, 120);
    const tone = random() < 0.6 ? '120, 116, 108' : '230, 228, 222';
    drawWrapped(x, y, r, CONCRETE_SIZE, (cx, cy) => {
      const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gradient.addColorStop(0, `rgba(${tone}, 0.12)`);
      gradient.addColorStop(1, `rgba(${tone}, 0)`);
      ctx.fillStyle = gradient;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
  }

  // Agregado fino y poros
  for (let i = 0; i < 2500; i++) {
    const x = random() * CONCRETE_SIZE;
    const y = random() * CONCRETE_SIZE;
    const r = between(0.4, 1.6);
    ctx.fillStyle = random() < 0.5 ? `rgba(90, 86, 80, ${between(0.2, 0.5)})` : `rgba(240, 238, 232, ${between(0.2, 0.5)})`;
    drawWrapped(x, y, r, CONCRETE_SIZE, (cx, cy) => ellipse(ctx, cx, cy, r, r, 0));
  }

  const image = ctx.getImageData(0, 0, CONCRETE_SIZE, CONCRETE_SIZE);
  for (let i = 0; i < image.data.length; i += 4) {
    const noise = (random() - 0.5) * 14;
    image.data[i] += noise;
    image.data[i + 1] += noise;
    image.data[i + 2] += noise;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function toRepeatingTexture(canvas: HTMLCanvasElement, maxAnisotropy: number): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

function drawGravelCanvases(): { color: HTMLCanvasElement; height: HTMLCanvasElement; macro: HTMLCanvasElement } {
  const random = mulberry32(1410);
  const between = (min: number, max: number) => min + random() * (max - min);
  const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];

  const color = createCanvas(GRAVEL_SIZE);
  const height = createCanvas(GRAVEL_SIZE);
  const colorCtx = color.getContext('2d')!;
  const heightCtx = height.getContext('2d')!;

  colorCtx.fillStyle = GRAVEL_BASE;
  colorCtx.fillRect(0, 0, GRAVEL_SIZE, GRAVEL_SIZE);
  heightCtx.fillStyle = '#000';
  heightCtx.fillRect(0, 0, GRAVEL_SIZE, GRAVEL_SIZE);

  // Manchas suaves de tierra dentro de la repetición; tenues para que no formen un patrón visible (la variación grande va en las manchas del shader)
  for (let i = 0; i < 70; i++) {
    const x = random() * GRAVEL_SIZE;
    const y = random() * GRAVEL_SIZE;
    const r = between(60, 220);
    const tone = random() < 0.5 ? '110, 95, 75' : '205, 190, 165';
    drawWrapped(x, y, r, GRAVEL_SIZE, (cx, cy) => {
      const gradient = colorCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gradient.addColorStop(0, `rgba(${tone}, 0.05)`);
      gradient.addColorStop(1, `rgba(${tone}, 0)`);
      colorCtx.fillStyle = gradient;
      colorCtx.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
  }

  // Piedras: sombra, cuerpo y brillo en el color; un domo (centro claro) en el relieve
  for (let i = 0; i < GRAVEL_PEBBLES; i++) {
    const x = random() * GRAVEL_SIZE;
    const y = random() * GRAVEL_SIZE;
    const rx = between(2.5, 8);
    const ry = rx * between(0.55, 1);
    const rotation = random() * Math.PI;
    const fill = pick(GRAVEL_PALETTE);
    const relief = Math.round(between(150, 255));

    drawWrapped(x, y, rx + 2, GRAVEL_SIZE, (cx, cy) => {
      colorCtx.fillStyle = 'rgba(45, 40, 34, 0.35)';
      ellipse(colorCtx, cx + 1, cy + 1.5, rx, ry, rotation);
      colorCtx.fillStyle = fill;
      ellipse(colorCtx, cx, cy, rx, ry, rotation);
      colorCtx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ellipse(colorCtx, cx - rx * 0.25, cy - ry * 0.3, rx * 0.45, ry * 0.4, rotation);

      const gradient = heightCtx.createRadialGradient(cx, cy, 0, cx, cy, rx);
      gradient.addColorStop(0, `rgb(${relief}, ${relief}, ${relief})`);
      gradient.addColorStop(1, 'rgb(40, 40, 40)');
      heightCtx.fillStyle = gradient;
      ellipse(heightCtx, cx, cy, rx, ry, rotation);
    });
  }

  // Polvo fino píxel a píxel (no rompe la repetición porque no depende de la posición)
  const image = colorCtx.getImageData(0, 0, GRAVEL_SIZE, GRAVEL_SIZE);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (random() - 0.5) * 18;
    data[i] += noise;
    data[i + 1] += noise;
    data[i + 2] += noise;
  }
  colorCtx.putImageData(image, 0, 0);

  // Manchas grandes en gris (0.5 = sin cambio): zonas de tierra más oscura o más clara, de varios metros
  const macro = createCanvas(MACRO_SIZE);
  const macroCtx = macro.getContext('2d')!;
  macroCtx.fillStyle = 'rgb(128, 128, 128)';
  macroCtx.fillRect(0, 0, MACRO_SIZE, MACRO_SIZE);
  for (let i = 0; i < 140; i++) {
    const x = random() * MACRO_SIZE;
    const y = random() * MACRO_SIZE;
    const r = between(25, 140);
    const tone = random() < 0.5 ? 0 : 255;
    const alpha = between(0.08, 0.3);
    drawWrapped(x, y, r, MACRO_SIZE, (cx, cy) => {
      const gradient = macroCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
      gradient.addColorStop(0, `rgba(${tone}, ${tone}, ${tone}, ${alpha})`);
      gradient.addColorStop(1, `rgba(${tone}, ${tone}, ${tone}, 0)`);
      macroCtx.fillStyle = gradient;
      macroCtx.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
  }

  return { color, height, macro };
}

/** Dibuja la figura y, si toca un borde, también su copia del lado opuesto, para que la textura empate al repetirse. */
function drawWrapped(x: number, y: number, radius: number, size: number, draw: (x: number, y: number) => void): void {
  const offsetsX = [0, ...(x - radius < 0 ? [size] : []), ...(x + radius > size ? [-size] : [])];
  const offsetsY = [0, ...(y - radius < 0 ? [size] : []), ...(y + radius > size ? [-size] : [])];
  offsetsX.forEach((dx) => offsetsY.forEach((dy) => draw(x + dx, y + dy)));
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rotation: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fill();
}

function createCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

/** Aleatorio con semilla: la grava sale igual cada vez que se abre la vista. */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
