import { Color, Material, Mesh, MeshStandardMaterial, Object3D, Raycaster } from 'three';

/** Intensidad del tinte de selección (brillo propio del material): se nota sin tapar la forma ni el sombreado del modelo. */
const SELECTION_EMISSIVE_INTENSITY = 0.55;

interface TintedMeshData {
  originalMaterial?: Material | Material[];
}

/** Equipo al que pertenece un objeto: el primero, subiendo por sus padres, que tenga `userData.equipmentId`. */
export function findEquipmentId(object: Object3D | null): string | null {
  for (let node: Object3D | null = object; node; node = node.parent) {
    const id = node.userData['equipmentId'];
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

/** Primer equipo (modelo, caja o losa) que toca el rayo dentro de `root`; null si no toca ninguno. */
export function pickEquipment(raycaster: Raycaster, root: Object3D | undefined): string | null {
  if (!root) return null;
  for (const hit of raycaster.intersectObject(root, true)) {
    const id = findEquipmentId(hit.object);
    if (id) return id;
  }
  return null;
}

/** Objeto seleccionable de la escena: un equipo o una tubería (id del recorrido, `userData.pipeId`). */
export interface SceneTarget {
  kind: 'equipment' | 'pipe';
  id: string;
}

export function sameTarget(a: SceneTarget | null, b: SceneTarget | null): boolean {
  return a === b || (!!a && !!b && a.kind === b.kind && a.id === b.id);
}

/** Tubería a la que pertenece un objeto: la primera, subiendo por sus padres, con `userData.pipeId`. */
export function findPipeId(object: Object3D | null): string | null {
  for (let node: Object3D | null = object; node; node = node.parent) {
    const id = node.userData['pipeId'];
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

/**
 * Lo más cercano que toca el rayo entre equipos y tuberías. Las piezas sin id (uniones, soportes) no cuentan ni tapan:
 * se sigue con el siguiente impacto.
 */
export function pickTarget(raycaster: Raycaster, equipmentRoot: Object3D | undefined, pipesRoot: Object3D | undefined): SceneTarget | null {
  const roots = [equipmentRoot, pipesRoot].filter((root): root is Object3D => !!root && root.visible);
  const hits = raycaster.intersectObjects(roots, true);
  for (const hit of hits) {
    const equipmentId = findEquipmentId(hit.object);
    if (equipmentId) return { kind: 'equipment', id: equipmentId };
    const pipeId = findPipeId(hit.object);
    if (pipeId) return { kind: 'pipe', id: pipeId };
  }
  return null;
}

/**
 * Tiñe un equipo dándole brillo propio del color indicado. Las copias de un mismo modelo comparten materiales, así que
 * cada pieza recibe una copia propia de su material (el original queda guardado para restaurarlo).
 */
export function applySelectionTint(equipment: Object3D, color: string, intensity = SELECTION_EMISSIVE_INTENSITY): void {
  const tint = new Color(color);
  equipment.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const data = mesh.userData as TintedMeshData;
    if (data.originalMaterial) return; // ya teñido
    data.originalMaterial = mesh.material;
    const tintOne = (material: Material): Material => {
      const copy = material.clone();
      if (copy instanceof MeshStandardMaterial) {
        copy.emissive = tint.clone();
        copy.emissiveIntensity = intensity;
      }
      return copy;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tintOne) : tintOne(mesh.material);
  });
}

/**
 * Pinta un objeto de un color liso, en vez de sumarle brillo: reemplaza el color de su material (p. ej. una tubería sin
 * flujo en gris, que con un tinte emisivo sobre su rojo no se distinguiría). Se quita igual que el tinte.
 */
export function applyPaint(object3d: Object3D, color: string): void {
  const paint = new Color(color);
  object3d.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const data = mesh.userData as TintedMeshData;
    if (data.originalMaterial) return; // ya teñido
    data.originalMaterial = mesh.material;
    const paintOne = (material: Material): Material => {
      const copy = material.clone();
      if (copy instanceof MeshStandardMaterial) {
        copy.color = paint.clone();
        copy.map = null; // sin textura: color liso
      }
      return copy;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(paintOne) : paintOne(mesh.material);
  });
}

/** Quita el tinte: restaura los materiales originales y libera las copias. */
export function clearSelectionTint(equipment: Object3D): void {
  equipment.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    const data = mesh.userData as TintedMeshData;
    if (!data.originalMaterial) return;
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose());
    mesh.material = data.originalMaterial;
    delete data.originalMaterial;
  });
}

/** Un clic es soltar el botón cerca de donde se presionó; si se movió más, fue un arrastre para girar o mover la cámara. */
export function isClick(down: { x: number; y: number }, up: { x: number; y: number }, tolerancePx = 5): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= tolerancePx;
}
