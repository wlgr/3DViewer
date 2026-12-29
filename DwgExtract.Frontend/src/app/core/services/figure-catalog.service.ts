import { HttpClient } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { Figure } from '../models/figure.models';

const THUMBNAIL_SIZE = 160;

/**
 * Catálogo de figuras 3D (los .glb de assets/diagram-builder-3d) y sus miniaturas.
 * Las miniaturas se renderizan una vez por sesión con un único WebGLRenderer fuera de pantalla.
 */
@Service()
export class FigureCatalogService {
  private readonly http = inject(HttpClient);
  private catalogPromise: Promise<Figure[]> | null = null;
  private thumbnailsStarted = false;

  readonly figures = signal<Figure[]>([]);
  /** figureId → dataURL PNG; las que aún no se generaron no están. */
  readonly thumbnails = signal<ReadonlyMap<string, string>>(new Map());

  load(): Promise<Figure[]> {
    this.catalogPromise ??= firstValueFrom(
      this.http.get<{ figures: Figure[] }>(`${environment.diagramBuilder.models3dUrl}figures-catalog.json`),
    )
      .then((catalog) => {
        this.figures.set(catalog.figures);
        return catalog.figures;
      })
      .catch((error: unknown) => {
        this.catalogPromise = null;
        throw error;
      });
    return this.catalogPromise;
  }

  label(figureId: string): string {
    return this.figures().find((f) => f.id === figureId)?.label ?? figureId;
  }

  /** Genera las miniaturas en segundo plano (three.js se carga aquí, fuera del bundle inicial). */
  async ensureThumbnails(): Promise<void> {
    if (this.thumbnailsStarted) return;
    this.thumbnailsStarted = true;
    const figures = await this.load();
    const { renderThumbnails } = await import('./figure-thumbnails');
    await renderThumbnails(figures, THUMBNAIL_SIZE, (id, url) =>
      this.thumbnails.update((current) => new Map(current).set(id, url)),
    );
  }
}
