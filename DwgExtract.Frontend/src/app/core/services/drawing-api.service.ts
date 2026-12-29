import { HttpClient, HttpErrorResponse, HttpEvent } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  ApiProblem,
  AssignmentImportResult,
  ComponentGroupDto,
  DrawingScene,
  DrawingSummary,
  FigureAssignment,
} from '../models/drawing.models';

/** Endpoints de /api/drawings del backend. */
@Service()
export class DrawingApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}drawings`;

  /** Sube el archivo y emite el progreso de carga; el último evento trae el resumen. */
  upload(file: File): Observable<HttpEvent<DrawingSummary>> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<DrawingSummary>(this.baseUrl, form, { reportProgress: true, observe: 'events' });
  }

  getSummary(id: string): Observable<DrawingSummary> {
    return this.http.get<DrawingSummary>(`${this.baseUrl}/${encodeURIComponent(id)}`);
  }

  getScene(id: string): Observable<DrawingScene> {
    return this.http.get<DrawingScene>(`${this.baseUrl}/${encodeURIComponent(id)}/scene`);
  }

  getGroups(id: string): Observable<ComponentGroupDto[]> {
    return this.http.get<ComponentGroupDto[]>(`${this.baseUrl}/${encodeURIComponent(id)}/groups`);
  }

  getAssignments(id: string): Observable<FigureAssignment> {
    return this.http.get<FigureAssignment>(`${this.baseUrl}/${encodeURIComponent(id)}/assignments`);
  }

  saveAssignments(id: string, assignment: FigureAssignment): Observable<FigureAssignment> {
    return this.http.put<FigureAssignment>(`${this.baseUrl}/${encodeURIComponent(id)}/assignments`, assignment);
  }

  /** Asignación guardada (o propuesta) como archivo JSON listo para descargar. */
  exportAssignments(id: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/${encodeURIComponent(id)}/assignments/export`, { responseType: 'blob' });
  }

  /** Filtra un archivo exportado contra este dibujo; no guarda nada. */
  importAssignments(id: string, file: unknown): Observable<AssignmentImportResult> {
    return this.http.post<AssignmentImportResult>(`${this.baseUrl}/${encodeURIComponent(id)}/assignments/import`, file);
  }
}

/** Mensaje legible para el usuario a partir de un error HTTP. */
export function describeHttpError(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'No se pudo conectar con el servidor. ¿Está el backend en ejecución?';
    if (error.status === 404) return 'El dibujo ya no está en memoria (el servidor se reinició o venció). Vuelva a subirlo.';
    if (error.status === 413) return 'El archivo es demasiado grande para el servidor.';
    const problem = error.error as ApiProblem | null;
    if (problem?.detail) return problem.detail;
    if (problem?.title) return problem.title;
    return `Error del servidor (${error.status}).`;
  }
  return 'Ocurrió un error inesperado.';
}
