import { Box3, Mesh, Object3D, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { environment } from '../../../environments/environment';
import { ModelPort, parsePortName } from './diagram-3d-orientation';

/** Modelo cargado: se clona una vez por equipo. Medidas en metros, con el origen en el centro de su base. */
export interface ModelTemplate {
  name: string;
  scene: Object3D;
  /** Ancho (x), alto (y) y profundidad (z) del modelo sin escalar. */
  size: Vector3;
  /** Centro de su caja envolvente: el modelo se desplaza para que este punto (a la altura de su base) quede en la posición del equipo. */
  center: Vector3;
  /** Altura de su punto más bajo (debería ser 0: origen en la base). */
  minY: number;
  /** Boquillas del modelo (Empties port_in_N / port_out_N / port_any_N); vacío si no tiene. */
  ports: ModelPort[];
}

/**
 * Boquillas del modelo, con la posición respecto del centro de su base (igual que se coloca el modelo) y la dirección
 * hacia afuera. La flecha del Empty en Blender es su eje Z local; al exportar a glTF (Y hacia arriba) queda como su eje
 * Y local (verificado con bomba.glb).
 */
export function readModelPorts(scene: Object3D, center: Vector3, minY: number): ModelPort[] {
  scene.updateMatrixWorld(true);
  const ports: ModelPort[] = [];
  scene.traverse((object) => {
    const parsed = parsePortName(object.name);
    if (!parsed) return;
    const position = object.getWorldPosition(new Vector3());
    const direction = new Vector3(0, 1, 0).transformDirection(object.matrixWorld);
    ports.push({
      name: object.name,
      ...parsed,
      position: { x: position.x - center.x, y: position.y - minY, z: position.z - center.z },
      direction: { x: direction.x, y: direction.y, z: direction.z },
    });
  });
  return ports.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Cachés de la sesión: la lista de modelos y cada modelo se descargan una sola vez, aunque la vista 3D se abra y cierre
 * varias veces. Al cerrar la vista se liberan sus recursos de la tarjeta gráfica, pero la geometría queda en memoria y
 * la siguiente vista la vuelve a subir sin descargarla.
 */
let availableModels: Promise<Set<string>> | null = null;
const modelCache = new Map<string, Promise<ModelTemplate | null>>();
const loader = new GLTFLoader();

/**
 * Nombres de los modelos que existen (models-3d.json). Se consulta la lista en vez de pedir cada .glb: el servidor
 * responde la página principal (no un 404) cuando el archivo no existe y eso rompería la carga.
 */
export function loadAvailableModels(): Promise<Set<string>> {
  availableModels ??= fetch(`${environment.diagramBuilder.models3dUrl}models-3d.json`)
    .then((response) => (response.ok ? response.json() : { models: [] }))
    .then((manifest: { models?: string[] }) => new Set(manifest.models ?? []))
    .catch(() => {
      availableModels = null; // reintenta la próxima vez que se abra la vista
      return new Set<string>();
    });
  return availableModels;
}

/** Modelo de un equipo por el nombre de su ícono; null si no existe o no se pudo cargar. */
export function loadModel(name: string): Promise<ModelTemplate | null> {
  return loadModelFile(name, `${name}.glb`);
}

/** Modelo por su ruta dentro de la carpeta de modelos 3D (p. ej. "assets/pump skid.glb"); `name` identifica la copia en caché. */
export function loadModelFile(name: string, path: string): Promise<ModelTemplate | null> {
  let model = modelCache.get(name);
  if (!model) {
    const url = path.split('/').map(encodeURIComponent).join('/');
    model = loader
      .loadAsync(`${environment.diagramBuilder.models3dUrl}${url}`)
      .then((gltf) => {
        const scene = gltf.scene;
        scene.traverse((object) => {
          if ((object as Mesh).isMesh) {
            object.castShadow = true;
            object.receiveShadow = true;
          }
        });
        // Las boquillas (Empties) no tienen geometría: no cuentan para la caja del modelo
        const box = new Box3().setFromObject(scene);
        const center = box.getCenter(new Vector3());
        return { name, scene, size: box.getSize(new Vector3()), center, minY: box.min.y, ports: readModelPorts(scene, center, box.min.y) };
      })
      .catch((error) => {
        console.warn(`Vista 3D: no se pudo cargar el modelo "${name}"`, error);
        modelCache.delete(name); // reintenta la próxima vez
        return null;
      });
    modelCache.set(name, model);
  }
  return model;
}

/** Copia del modelo para un equipo: comparte geometría y materiales con el original. */
export function cloneModel(template: ModelTemplate): Object3D {
  return template.scene.clone(true);
}
