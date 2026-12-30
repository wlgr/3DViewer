import { HttpEventType } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { DrawingSummary } from '../../core/models/drawing.models';
import { DrawingApiService, describeHttpError } from '../../core/services/drawing-api.service';
import { DrawingReport } from './drawing-report';

const ACCEPTED = ['.dwg', '.dxf', '.pdf'];

@Component({
  selector: 'app-upload-page',
  imports: [DrawingReport, RouterLink],
  templateUrl: './upload-page.html',
  styleUrl: './upload-page.scss',
})
export class UploadPage {
  private readonly api = inject(DrawingApiService);
  private readonly router = inject(Router);
  private upload?: Subscription;

  protected readonly dragging = signal(false);
  protected readonly fileName = signal<string | null>(null);
  /** 0–100 mientras se sube; null si no hay subida en curso. */
  protected readonly progress = signal<number | null>(null);
  protected readonly processing = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly summary = signal<DrawingSummary | null>(null);
  protected readonly busy = computed(() => this.progress() !== null || this.processing());

  constructor() {
    inject(DestroyRef).onDestroy(() => this.upload?.unsubscribe());
  }

  protected onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.start(file);
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.busy()) this.dragging.set(true);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file && !this.busy()) this.start(file);
  }

  protected openAssignment(): void {
    const summary = this.summary();
    if (summary) void this.router.navigate(['/drawings', summary.id, 'assign']);
  }

  private start(file: File): void {
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
    this.summary.set(null);
    this.fileName.set(file.name);
    if (!ACCEPTED.includes(extension)) {
      this.error.set(`"${file.name}" no es un archivo .dwg, .dxf o .pdf.`);
      return;
    }
    this.error.set(null);
    this.progress.set(0);
    this.upload?.unsubscribe();
    this.upload = this.api.upload(file).subscribe({
      next: (event) => {
        if (event.type === HttpEventType.UploadProgress) {
          const percent = event.total ? Math.round((100 * event.loaded) / event.total) : 0;
          this.progress.set(percent);
          // Con el archivo completo, el servidor lo está leyendo y clasificando
          if (percent >= 100) {
            this.progress.set(null);
            this.processing.set(true);
          }
        } else if (event.type === HttpEventType.Response && event.body) {
          this.summary.set(event.body);
        }
      },
      error: (error: unknown) => {
        this.error.set(describeHttpError(error));
        this.progress.set(null);
        this.processing.set(false);
      },
      complete: () => {
        this.progress.set(null);
        this.processing.set(false);
      },
    });
  }
}
