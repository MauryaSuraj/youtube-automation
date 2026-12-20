import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { EMPTY, catchError, switchMap, timer } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';

interface Script {
  id: string;
  title: string;
  version: number;
  status: string;
}

interface RenderOutput {
  id: string;
  type: 'MP4' | 'PREVIEW' | 'THUMBNAIL' | 'SUBTITLE';
  relativePath: string;
  mimeType: string;
  durationSeconds: number | null;
}

interface RenderProject {
  id: string;
  title: string;
  format: string;
  status: 'DRAFT' | 'QUEUE_PENDING' | 'RENDERING' | 'READY' | 'FAILED' | 'CANCELLED';
  errorMessage: string | null;
  outputs: RenderOutput[];
  renderJobs: Array<{ status: string; progress: number }>;
  qualityChecks: Array<{ passed: boolean; durationSeconds: number | null; hasVideo: boolean; hasAudio: boolean }>;
}

@Component({
  standalone: true,
  imports: [ReactiveFormsModule],
  template: `
    <div class="page">
      <header><p>VIDEO PRODUCTION</p><h1>Render Studio</h1></header>
      @if (error()) { <p class="error">{{ error() }}</p> }

      @if (!context.selectedChannel()) {
        <div class="empty">Select a channel first.</div>
      } @else {
        <form [formGroup]="form" (ngSubmit)="createProject()">
          <label>
            <span>Script</span>
            <select formControlName="scriptId">
              @for (script of scripts(); track script.id) {
                <option [value]="script.id">{{ script.title }} · v{{ script.version }}</option>
              }
            </select>
          </label>
          <label>
            <span>Format</span>
            <select formControlName="format">
              <option value="landscape">Landscape 1920×1080</option>
              <option value="preview">Preview 1280×720</option>
              <option value="portrait">Short 1080×1920</option>
            </select>
          </label>
          <button [disabled]="form.invalid || !scripts().length">Create project</button>
        </form>

        <div class="projects">
          @for (project of projects(); track project.id) {
            <article>
              <div class="project-heading">
                <div>
                  <strong>{{ project.title }}</strong>
                  <small>{{ project.format }} · {{ project.status }}</small>
                </div>
                @if (project.status === 'DRAFT' || project.status === 'FAILED') {
                  <button type="button" (click)="enqueue(project.id)">Render</button>
                }
              </div>

              @if (project.errorMessage) {
                <p class="error">{{ project.errorMessage }}</p>
              }
              @if ((project.status === 'QUEUE_PENDING' || project.status === 'RENDERING') && project.renderJobs[0]; as job) {
                <p>Progress: {{ job.progress }}%</p>
              }

              @if (project.status === 'READY') {
                <div class="outputs">
                  @for (output of project.outputs; track output.id) {
                    <a [href]="outputUrl(project.id, output)"
                       [download]="output.relativePath.split('/').pop()"
                       target="_blank">
                      {{ output.type }}
                    </a>
                  }
                </div>
                @if (project.qualityChecks[0]; as quality) {
                  <div class="quality">
                    Quality: {{ quality.passed ? 'Passed' : 'Failed' }}
                    · Video: {{ quality.hasVideo ? 'Yes' : 'No' }}
                    · Audio: {{ quality.hasAudio ? 'Yes' : 'No' }}
                  </div>
                }
              }
            </article>
          } @empty {
            <div class="empty">No render projects for this channel.</div>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}
    h1{margin:0 0 20px}form{display:grid;grid-template-columns:2fr 1fr auto;gap:8px;margin-bottom:14px}
    label{display:grid;gap:5px;font-size:11px;color:#738096}select,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}
    form button,.project-heading button{border:0;background:#6558dc;color:#fff}
    .projects{display:grid;gap:8px}.projects article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}
    .project-heading{display:flex;justify-content:space-between}.project-heading strong,.project-heading small{display:block}
    .project-heading small{color:#738096;margin-top:3px}.project-heading button{border-radius:8px;padding:8px 12px}
    .outputs{display:flex;gap:7px;margin-top:10px}.outputs a{border:1px solid #ddd6fb;border-radius:8px;padding:7px 9px;color:#6258c9;font-size:12px}
    .quality{margin-top:8px;color:#738096;font-size:11px}.error{color:#c64444}.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}
  `],
})
export class ProductionPageComponent {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  readonly context = inject(ChannelContextService);
  readonly scripts = signal<Script[]>([]);
  readonly projects = signal<RenderProject[]>([]);
  readonly error = signal('');

  readonly form = this.fb.nonNullable.group({
    scriptId: ['', [Validators.required]],
    format: ['landscape', [Validators.required]],
  });

  constructor() {
    effect((onCleanup) => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      this.scripts.set([]);
      this.projects.set([]);
      this.error.set('');
      this.form.controls.scriptId.setValue('');
      if (!channelId) return;
      const scriptsSubscription = this.http.get<Script[]>(
        `http://localhost:3000/api/v1/channels/${channelId}/scripts`,
        { withCredentials: true },
      ).subscribe({
        next: (scripts) => {
          this.scripts.set(scripts);
          if (scripts[0]) this.form.controls.scriptId.setValue(scripts[0].id);
        },
        error: () => this.error.set('Could not load scripts.'),
      });
      const projectsSubscription = timer(0, 3000).pipe(
        switchMap(() => this.http.get<RenderProject[]>(
          `http://localhost:3000/api/v1/channels/${channelId}/render-projects`,
          { withCredentials: true },
        ).pipe(catchError(() => {
          this.error.set('Could not load render projects. Retrying.');
          return EMPTY;
        }))),
      ).subscribe((projects) => this.projects.set(projects));
      onCleanup(() => {
        scriptsSubscription.unsubscribe();
        projectsSubscription.unsubscribe();
      });
    });
  }

  createProject(): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) return;
    const value = this.form.getRawValue();
    this.http.post<RenderProject>(
      `http://localhost:3000/api/v1/channels/${channelId}/render-projects`,
      { scriptId: value.scriptId, format: value.format },
      { withCredentials: true, headers: this.headers() },
    ).subscribe({
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not create render project.');
        }
      },
    });
  }

  enqueue(projectId: string): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) return;
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/render-projects/${projectId}/render`,
      {},
      { withCredentials: true, headers: this.headers() },
    ).subscribe({
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not queue render.');
        }
      },
    });
  }

  outputUrl(projectId: string, output: RenderOutput): string {
    const channelId = this.context.selectedChannelId();
    return `http://localhost:3000/api/v1/channels/${channelId}/render-projects/${projectId}/outputs/${output.type}`;
  }

  private headers(): HttpHeaders {
    return new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() });
  }
}
