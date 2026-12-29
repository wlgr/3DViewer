import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Raycaster, Vector2 } from 'three';
import {
  applySelectionTint,
  clearSelectionTint,
  findEquipmentId,
  findPipeId,
  isClick,
  pickEquipment,
  pickTarget,
  sameTarget,
} from './diagram-3d-selection';

/** Equipo de prueba: un grupo con el id y una pieza interna (como los modelos .glb), más su losa con el mismo id. */
function equipment(id: string, x: number, material: MeshStandardMaterial): { holder: Group; piece: Mesh; pad: Mesh } {
  const holder = new Group();
  holder.name = `equipment:${id}`;
  holder.userData = { equipmentId: id };
  const piece = new Mesh(new BoxGeometry(1, 1, 1), material);
  const inner = new Group();
  inner.add(piece);
  holder.add(inner);
  holder.position.set(x, 0.5, 0);
  const pad = new Mesh(new BoxGeometry(2, 0.1, 2), material);
  pad.position.set(x, 0, 0);
  pad.userData = { equipmentId: id };
  return { holder, piece, pad };
}

describe('diagram-3d-selection: qué equipo toca el clic', () => {
  const shared = new MeshStandardMaterial({ color: 0xffffff });
  const root = new Group();
  const a = equipment('a', 0, shared);
  const b = equipment('b', 5, shared);
  root.add(a.holder, a.pad, b.holder, b.pad);
  root.updateMatrixWorld(true);

  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  const raycaster = new Raycaster();
  const aimAt = (x: number, y: number, z: number) => {
    camera.position.set(x, y + 10, z + 0.001);
    camera.lookAt(x, y, z);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(new Vector2(0, 0), camera);
  };

  it('desde una pieza interna del modelo sube hasta el id del equipo', () => {
    expect(findEquipmentId(a.piece)).toBe('a');
    aimAt(5, 1, 0);
    expect(pickEquipment(raycaster, root)).toBe('b');
  });

  it('la losa también selecciona su equipo', () => {
    aimAt(0.9, 0, 0.9); // fuera del modelo (1×1), dentro de la losa (2×2)
    expect(pickEquipment(raycaster, root)).toBe('a');
  });

  it('fuera de los equipos no selecciona nada', () => {
    aimAt(20, 0, 20);
    expect(pickEquipment(raycaster, root)).toBeNull();
    expect(pickEquipment(raycaster, undefined)).toBeNull();
  });
});

describe('diagram-3d-selection: equipos y tuberías', () => {
  const material = new MeshStandardMaterial({ color: 0xffffff });
  const equipmentRoot = new Group();
  const valve = equipment('v', 0, material);
  equipmentRoot.add(valve.holder, valve.pad);

  // Tubería como la arma buildPipesGroup: grupo `pipe:<run>` con userData.pipeId y su tubo adentro; más una unión sin id
  const pipesRoot = new Group();
  const pipe = new Group();
  pipe.name = 'pipe:run-3';
  pipe.userData = { pipeId: 'run-3' };
  const tube = new Mesh(new BoxGeometry(10, 0.3, 0.3), material);
  tube.position.set(10, 0.3, 0);
  pipe.add(tube);
  const joint = new Mesh(new BoxGeometry(1, 1, 1), material);
  joint.position.set(20, 0.3, 0);
  pipesRoot.add(pipe, joint);
  equipmentRoot.updateMatrixWorld(true);
  pipesRoot.updateMatrixWorld(true);

  const camera = new PerspectiveCamera(45, 1, 0.1, 100);
  const raycaster = new Raycaster();
  const aimAt = (x: number, z: number) => {
    camera.position.set(x, 10, z + 0.001);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(new Vector2(0, 0), camera);
  };

  it('el tubo sube hasta el id de su recorrido', () => {
    expect(findPipeId(tube)).toBe('run-3');
    expect(findPipeId(joint)).toBeNull();
  });

  it('distingue equipo y tubería, y una unión sin id no selecciona nada', () => {
    aimAt(0, 0);
    expect(pickTarget(raycaster, equipmentRoot, pipesRoot)).toEqual({ kind: 'equipment', id: 'v' });
    aimAt(10, 0);
    expect(pickTarget(raycaster, equipmentRoot, pipesRoot)).toEqual({ kind: 'pipe', id: 'run-3' });
    aimAt(20, 0);
    expect(pickTarget(raycaster, equipmentRoot, pipesRoot)).toBeNull();
  });

  it('las capas ocultas no se pueden seleccionar', () => {
    aimAt(10, 0);
    pipesRoot.visible = false;
    expect(pickTarget(raycaster, equipmentRoot, pipesRoot)).toBeNull();
    pipesRoot.visible = true;
  });

  it('compara objetivos por tipo e id', () => {
    expect(sameTarget({ kind: 'pipe', id: 'a' }, { kind: 'pipe', id: 'a' })).toBe(true);
    expect(sameTarget({ kind: 'pipe', id: 'a' }, { kind: 'equipment', id: 'a' })).toBe(false);
    expect(sameTarget(null, null)).toBe(true);
    expect(sameTarget({ kind: 'pipe', id: 'a' }, null)).toBe(false);
  });
});

describe('diagram-3d-selection: tinte', () => {
  it('tiñe solo el equipo seleccionado aunque comparta material con otro', () => {
    const shared = new MeshStandardMaterial({ color: 0xffffff });
    const a = equipment('a', 0, shared);
    const b = equipment('b', 5, shared);

    applySelectionTint(a.holder, '#0014dc');
    const tinted = a.piece.material as MeshStandardMaterial;
    expect(tinted).not.toBe(shared);
    expect(tinted.emissive.getHexString()).toBe('0014dc');
    expect(b.piece.material).toBe(shared);
    expect(shared.emissive.getHexString()).toBe('000000');
  });

  it('al quitar el tinte vuelve el material original; teñir dos veces no apila copias', () => {
    const shared = new MeshStandardMaterial({ color: 0xffffff });
    const a = equipment('a', 0, shared);
    applySelectionTint(a.holder, '#0014dc');
    const firstCopy = a.piece.material;
    applySelectionTint(a.holder, '#0014dc');
    expect(a.piece.material).toBe(firstCopy);

    clearSelectionTint(a.holder);
    expect(a.piece.material).toBe(shared);
    expect(a.piece.userData['originalMaterial']).toBeUndefined();
  });
});

describe('diagram-3d-selection: clic o arrastre', () => {
  it('soltar cerca de donde se presionó es un clic; más lejos es un arrastre', () => {
    expect(isClick({ x: 100, y: 100 }, { x: 103, y: 104 })).toBe(true);
    expect(isClick({ x: 100, y: 100 }, { x: 120, y: 100 })).toBe(false);
  });
});
