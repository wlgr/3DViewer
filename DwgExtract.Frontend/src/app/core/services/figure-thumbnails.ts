import {
  Box3,
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three';
import { cloneModel, loadModel } from '../../features/viewer-3d/engine/diagram-3d-models';
import { Figure } from '../models/figure.models';

/** Renderiza una miniatura por figura, de a una, y avisa cada vez que termina una. */
export async function renderThumbnails(
  figures: Figure[],
  size: number,
  onThumbnail: (figureId: string, dataUrl: string) => void,
): Promise<void> {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return; // sin WebGL (pruebas, navegadores antiguos): el catálogo se muestra sin miniaturas
  }
  renderer.setPixelRatio(1);
  renderer.setSize(size, size);
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0x8a8f99, 2.2));
  const sun = new DirectionalLight(0xffffff, 2.5);
  sun.position.set(3, 5, 4);
  scene.add(sun);
  const camera = new PerspectiveCamera(35, 1, 0.01, 1000);

  try {
    for (const figure of figures) {
      const template = await loadModel(figure.id);
      if (!template) continue;
      const model = cloneModel(template);
      scene.add(model);
      const sphere = new Box3().setFromObject(model).getBoundingSphere(new Sphere());
      const distance = sphere.radius / Math.sin((camera.fov * Math.PI) / 360);
      const direction = new Vector3(1, 0.75, 1.2).normalize();
      camera.position.copy(sphere.center).addScaledVector(direction, distance * 1.05);
      camera.near = distance / 100;
      camera.far = distance * 10;
      camera.updateProjectionMatrix();
      camera.lookAt(sphere.center);
      renderer.render(scene, camera);
      onThumbnail(figure.id, renderer.domElement.toDataURL('image/png'));
      scene.remove(model);
      // Cede el hilo entre modelos para no congelar la interfaz
      await new Promise((resolve) => setTimeout(resolve));
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
