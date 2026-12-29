import { Service, signal } from '@angular/core';
import { DrawingScene, FigureAssignment } from '../models/drawing.models';

/**
 * Escena y asignación del dibujo abierto, compartidas entre la pantalla de asignación y la vista 3D
 * para no volver a descargarlas al cambiar de pantalla.
 */
@Service()
export class DrawingSessionService {
  readonly drawingId = signal<string | null>(null);
  readonly scene = signal<DrawingScene | null>(null);
  readonly assignment = signal<FigureAssignment | null>(null);

  open(id: string, scene: DrawingScene, assignment: FigureAssignment): void {
    this.drawingId.set(id);
    this.scene.set(scene);
    this.assignment.set(assignment);
  }

  /** Datos en memoria si corresponden al dibujo pedido. */
  cached(id: string): { scene: DrawingScene; assignment: FigureAssignment } | null {
    const scene = this.scene();
    const assignment = this.assignment();
    return this.drawingId() === id && scene && assignment ? { scene, assignment } : null;
  }
}
