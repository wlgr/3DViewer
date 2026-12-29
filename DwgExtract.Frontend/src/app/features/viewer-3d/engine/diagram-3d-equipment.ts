import { BoxGeometry, BufferGeometry, CanvasTexture, Group, Material, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { environment } from '../../../environments/environment';
import { DiagramImage2D } from '../../../shared/diagram-3d/diagram-svg.models';
import { CONCRETE_TILE_METERS, createConcreteMaterial } from './diagram-3d-environment';
import { DiagramLayout, EquipmentPlacement, PAD_HEIGHT, Size3 } from './diagram-3d-layout';
import { cloneModel, loadAvailableModels, loadModel, loadModelFile, ModelTemplate } from './diagram-3d-models';
import { PlatformPlacement } from './diagram-3d-platforms';
import { PlatformKind, PLATFORMS, PlatformSpec } from '../../../shared/diagram-3d/diagram-platform';

export interface EquipmentAssets {
  /** Modelos cargados, por nombre de ícono. */
  templates: Map<string, ModelTemplate>;
  /** Ícono dibujado en un lienzo, para la caja de los equipos sin modelo. */
  iconCanvases: Map<string, HTMLCanvasElement>;
  /** Durmiente prefabricado bajo las tuberías (null si no se pudo cargar: se usan bloques simples). */
  sleeper: ModelTemplate | null;
  /** Modelos de las plataformas (skid y torre), solo si algún equipo va "Sobre plataforma". */
  platforms: Map<PlatformKind, ModelTemplate>;
}

/** Durmiente prefabricado de concreto con platina galvanizada, bajo las tuberías a ras del suelo. */
const SLEEPER_FILE = 'assets/precast-concrete-pipe-sleeper-foundation-block.glb';
const ICON_CANVAS_SIZE = 256;
const FALLBACK_SIDE_COLOR = 0x8f99a3;
/** Estructura de acero (m) que reemplaza a la plataforma si su modelo no se pudo cargar: perfiles grises, dados de concreto. */
const STAND_COLOR = 0x5b6470;
const STAND_LEG = 0.12;
const STAND_BEAM = 0.14;
const STAND_MARGIN = 0.1;
const STAND_FOOTING = 0.35;
const STAND_FOOTING_HEIGHT = 0.15;
/** Más alta que esto, la estructura lleva un marco intermedio. */
const STAND_BRACED_HEIGHT = 1.8;
const iconCache = new Map<string, Promise<HTMLCanvasElement | null>>();

/**
 * Carga lo que necesitan los equipos del diagrama: el modelo de los que lo tienen y el ícono de los que no.
 * `onProgress` informa cuántos modelos van cargados de cuántos.
 */
export async function loadEquipmentAssets(images: DiagramImage2D[], onProgress?: (loaded: number, total: number) => void): Promise<EquipmentAssets> {
  const names = [...new Set(images.filter((image) => image.kind === 'equipment').map((image) => image.name))];
  const available = await loadAvailableModels();
  const withModel = names.filter((name) => available.has(name));
  const withoutModel = names.filter((name) => !available.has(name));

  let loaded = 0;
  onProgress?.(0, withModel.length);
  const templates = new Map<string, ModelTemplate>();
  const iconCanvases = new Map<string, HTMLCanvasElement>();
  const platforms = new Map<PlatformKind, ModelTemplate>();
  // Los durmientes van bajo las tuberías de cualquier diagrama: se cargan siempre, junto con los equipos
  const sleeper = loadModelFile('site:sleeper', SLEEPER_FILE);
  // Las plataformas solo se descargan si algún equipo las usa
  const needsPlatforms = images.some((image) => image.kind === 'equipment' && image.position3d.mode === 'elevated');
  await Promise.all([
    ...withModel.map(async (name) => {
      const template = await loadModel(name);
      onProgress?.(++loaded, withModel.length);
      if (template) templates.set(name, template);
      // Si el .glb falla, el equipo se muestra como caja con su ícono
      else await loadIcon(name).then((canvas) => canvas && iconCanvases.set(name, canvas));
    }),
    ...withoutModel.map((name) => loadIcon(name).then((canvas) => canvas && iconCanvases.set(name, canvas))),
    ...(needsPlatforms ? (Object.values(PLATFORMS) as PlatformSpec[]) : []).map((spec) =>
      loadModelFile(`platform:${spec.kind}`, spec.file).then((template) => template && platforms.set(spec.kind, template)),
    ),
  ]);
  return { templates, iconCanvases, platforms, sleeper: await sleeper };
}

/** Grupo con los equipos (modelo o caja) y sus losas de concreto, según la distribución calculada. */
export function buildEquipmentGroup(layout: DiagramLayout, assets: EquipmentAssets, maxAnisotropy: number): Group {
  const group = new Group();
  group.name = 'equipment';
  const concrete = createConcreteMaterial(maxAnisotropy);
  const fallbackSide = new MeshStandardMaterial({ color: FALLBACK_SIDE_COLOR, roughness: 0.7, metalness: 0.1 });
  const steel = new MeshStandardMaterial({ color: STAND_COLOR, roughness: 0.55, metalness: 0.45 });
  const iconMaterials = new Map<string, Material>();

  layout.placements.forEach((placement) => {
    const template = placement.hasModel ? assets.templates.get(placement.name) : undefined;
    const equipment = template ? placeModel(template, placement) : buildFallbackBox(placement, fallbackSide, iconMaterial(placement.name));
    equipment.name = `equipment:${placement.id}`;
    equipment.userData = { equipmentId: placement.id, label: placement.label };
    group.add(equipment);

    if (placement.pad) {
      const pad = new Mesh(boxWithTiledUvs({ x: placement.pad.width, y: PAD_HEIGHT, z: placement.pad.depth }, CONCRETE_TILE_METERS), concrete);
      pad.position.set(placement.position.x, PAD_HEIGHT / 2, placement.position.z);
      // Solo recibe sombra: tan delgada, proyectarla no aporta y produce manchas en sus propios bordes
      pad.receiveShadow = true;
      pad.name = `pad:${placement.id}`;
      // La losa también selecciona su equipo al hacer clic
      pad.userData = { equipmentId: placement.id };
      group.add(pad);
    }
    if (placement.platform) {
      const model = assets.platforms.get(placement.platform.kind);
      group.add(model ? placePlatform(model, placement, placement.platform) : buildStand(placement, placement.platform.seatHeight, steel, concrete));
    }
  });

  return group;

  function iconMaterial(name: string): Material {
    let material = iconMaterials.get(name);
    if (!material) {
      const canvas = assets.iconCanvases.get(name);
      const map = canvas ? new CanvasTexture(canvas) : null;
      if (map) map.colorSpace = SRGBColorSpace;
      material = new MeshStandardMaterial({ map, color: map ? 0xffffff : FALLBACK_SIDE_COLOR, roughness: 0.8 });
      iconMaterials.set(name, material);
    }
    return material;
  }
}

/** Copia del modelo, escalada y desplazada para que el centro de su base quede en la posición del equipo. */
function placeModel(template: ModelTemplate, placement: EquipmentPlacement): Group {
  const model = cloneModel(template);
  model.scale.setScalar(placement.scale);
  model.position.set(-template.center.x * placement.scale, -template.minY * placement.scale, -template.center.z * placement.scale);
  const holder = new Group();
  holder.position.set(placement.position.x, placement.position.y, placement.position.z);
  // El giro es sobre el centro de la base: la posición en el piso no cambia
  holder.rotation.y = (placement.rotation * Math.PI) / 180;
  holder.add(model);
  return holder;
}

/**
 * Estructura de acero que sostiene a un equipo "Sobre plataforma" si el modelo de su plataforma no se pudo cargar: una
 * pata en cada esquina (sobre su dado de concreto), un marco perimetral y dos vigas bajo el equipo a su altura y, si es
 * alta, un marco intermedio que la rigidiza.
 * Hacer clic en ella selecciona su equipo, como la losa.
 */
function buildStand(placement: EquipmentPlacement, height: number, steel: Material, concrete: Material): Group {
  const { position, size } = placement;
  const halfX = size.x / 2 + STAND_MARGIN;
  const halfZ = size.z / 2 + STAND_MARGIN;
  const stand = new Group();
  stand.name = `stand:${placement.id}`;
  stand.userData = { equipmentId: placement.id };
  stand.position.set(position.x, 0, position.z);

  const part = (geometry: BufferGeometry, material: Material, x: number, y: number, z: number) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    stand.add(mesh);
  };
  const beamTop = height - STAND_BEAM / 2;
  const frameAt = (y: number) => {
    [-halfZ, halfZ].forEach((z) => part(new BoxGeometry(halfX * 2 + STAND_LEG, STAND_BEAM, STAND_BEAM), steel, 0, y, z));
    [-halfX, halfX].forEach((x) => part(new BoxGeometry(STAND_BEAM, STAND_BEAM, halfZ * 2), steel, x, y, 0));
  };

  [-halfX, halfX].forEach((x) =>
    [-halfZ, halfZ].forEach((z) => {
      part(new BoxGeometry(STAND_FOOTING, STAND_FOOTING_HEIGHT, STAND_FOOTING), concrete, x, STAND_FOOTING_HEIGHT / 2, z);
      part(new BoxGeometry(STAND_LEG, height - STAND_FOOTING_HEIGHT, STAND_LEG), steel, x, (height + STAND_FOOTING_HEIGHT) / 2, z);
    }),
  );
  frameAt(beamTop);
  // Vigas bajo el equipo, a un tercio de cada lado: es donde apoya
  [-halfX / 3, halfX / 3].forEach((x) => part(new BoxGeometry(STAND_BEAM, STAND_BEAM, halfZ * 2), steel, x, beamTop, 0));
  if (height > STAND_BRACED_HEIGHT) frameAt(height / 2);
  return stand;
}

/**
 * Plataforma (skid o torre) bajo un equipo "Sobre plataforma": el modelo, escalado sin deformarse, con su origen (el
 * centro de su planta, que coincide con el de su superficie de apoyo) bajo el equipo. Hacer clic en ella selecciona
 * su equipo, como la losa.
 */
function placePlatform(template: ModelTemplate, placement: EquipmentPlacement, platform: PlatformPlacement): Group {
  const model = cloneModel(template);
  model.scale.setScalar(platform.scale);
  model.position.y = -template.minY * platform.scale;
  const holder = new Group();
  holder.name = `stand:${placement.id}`;
  holder.userData = { equipmentId: placement.id };
  holder.position.set(placement.position.x, 0, placement.position.z);
  holder.rotation.y = (platform.rotation * Math.PI) / 180;
  holder.add(model);
  return holder;
}

/** Caja del tamaño del ícono con el ícono al frente y atrás (equipos sin modelo 3D). */
function buildFallbackBox(placement: EquipmentPlacement, side: Material, icon: Material): Mesh {
  const { size, position } = placement;
  // Orden de las caras de BoxGeometry: +x, -x, +y, -y, +z (frente), -z (atrás)
  const box = new Mesh(new BoxGeometry(size.x, size.y, size.z), [side, side, side, side, icon, icon]);
  box.position.set(position.x, position.y + size.y / 2, position.z);
  box.castShadow = true;
  box.receiveShadow = true;
  return box;
}

/** Caja cuyas coordenadas de textura van en metros / `tileMeters`: la textura se repite igual en losas de cualquier tamaño. */
function boxWithTiledUvs(size: Size3, tileMeters: number): BoxGeometry {
  const geometry = new BoxGeometry(size.x, size.y, size.z);
  const uv = geometry.getAttribute('uv');
  // Cada cara tiene 4 vértices, en el orden +x, -x, +y, -y, +z, -z; se indica qué medidas recorren su u y su v
  const faceDimensions: [number, number][] = [
    [size.z, size.y],
    [size.z, size.y],
    [size.x, size.z],
    [size.x, size.z],
    [size.x, size.y],
    [size.x, size.y],
  ];
  faceDimensions.forEach(([uSize, vSize], face) => {
    for (let vertex = face * 4; vertex < face * 4 + 4; vertex++) {
      uv.setXY(vertex, (uv.getX(vertex) * uSize) / tileMeters, (uv.getY(vertex) * vSize) / tileMeters);
    }
  });
  uv.needsUpdate = true;
  return geometry;
}

/** El ícono .svg dibujado en un lienzo cuadrado (centrado, sin deformar) para usarlo como textura. */
function loadIcon(name: string): Promise<HTMLCanvasElement | null> {
  let icon = iconCache.get(name);
  if (!icon) {
    icon = new Promise<HTMLCanvasElement | null>((resolve) => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = ICON_CANVAS_SIZE;
        canvas.height = ICON_CANVAS_SIZE;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, ICON_CANVAS_SIZE, ICON_CANVAS_SIZE);
        const ratio = (image.naturalWidth || 1) / (image.naturalHeight || 1);
        const padding = ICON_CANVAS_SIZE * 0.1;
        const available = ICON_CANVAS_SIZE - padding * 2;
        const width = ratio >= 1 ? available : available * ratio;
        const height = ratio >= 1 ? available / ratio : available;
        ctx.drawImage(image, (ICON_CANVAS_SIZE - width) / 2, (ICON_CANVAS_SIZE - height) / 2, width, height);
        resolve(canvas);
      };
      image.onerror = () => {
        iconCache.delete(name);
        resolve(null);
      };
      image.src = `${environment.diagramBuilder.imagesUrl}${encodeURIComponent(name)}.svg`;
    });
    iconCache.set(name, icon);
  }
  return icon;
}
