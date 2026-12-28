import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { EMPTY, Subscription, catchError, finalize, switchMap, timer } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ProjectScopeService } from '../project-scope.service';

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
  scriptId: string;
  title: string;
  format: string;
  width: number;
  height: number;
  workflowManaged: boolean;
  status: 'DRAFT' | 'QUEUE_PENDING' | 'RENDERING' | 'READY' | 'FAILED' | 'CANCELLED';
  errorMessage: string | null;
  outputs: RenderOutput[];
  renderJobs: Array<{ id: string; status: string; attempts: number; progress: number; errorMessage: string | null }>;
  timeline?: Array<{sceneNumber:number;sceneTitle:string;durationSeconds:number;musicMood?:string;musicSource?:string;plannedDurationSeconds?:number;audioDuration?:number;captionTiming?:string;timingWarning?:string;soundCueWarnings?:string[]}>;
  qualityChecks: Array<{ passed: boolean; durationSeconds: number | null; hasVideo: boolean; hasAudio: boolean }>;
}

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <div class="page">
      <header><p>VIDEO PRODUCTION</p><h1>Render Studio</h1><a [routerLink]="['/channels',context.selectedChannelId(),'render-settings']">Music & editing preferences</a></header>
      @if (selectedProject(); as selected) {
        <p>Project: <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ projectId: selected.id }">{{ selected.title }}</a></p>
        @if (!selected.scriptId) { <p>This project has no script to render.</p> }
      }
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
              <option value="preview">Preview (story aspect ratio)</option>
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
                  <small>{{ project.format }} · {{ project.width }}×{{ project.height }} · {{ project.status }}</small>
                </div>
                @if (!project.workflowManaged && (project.status === 'DRAFT' || project.status === 'FAILED' || project.status === 'CANCELLED')) {
                  <button type="button" (click)="enqueue(project.id)">Render</button>
                }
              </div>

              @if (project.workflowManaged && (project.status === 'FAILED' || project.status === 'CANCELLED')) {
                <p>Restart production from the video project to retry this workflow render.</p>
              }
              @if (project.errorMessage) {
                <p class="error">{{ project.errorMessage }}</p>
              }
              @if ((project.status === 'QUEUE_PENDING' || project.status === 'RENDERING') && project.renderJobs[0]; as job) {
                <p>Progress: {{ job.progress }}%</p>
                @if (job.errorMessage) { <p class="error">{{ job.errorMessage }}</p> }
                @if (job.status === 'QUEUE_PENDING' && job.attempts === 0) {
                  <button type="button" [disabled]="cancelling().has(job.id)" (click)="cancelJob(project.id, job.id)">
                    Cancel queued render
                  </button>
                }
                @if ((job.status === 'RUNNING' || job.status === 'QUEUE_PENDING') && job.attempts > 0) {
                  <button type="button" [disabled]="cancelling().has(job.id)" (click)="recoverStoppedJob(project.id, job.id)">
                    Recover stopped render
                  </button>
                }
              }

              @if (project.status === 'READY') {
                <div class="outputs">
                  @for (output of project.outputs; track output.id) {
                    @if (output.type === 'MP4') {
                      <video controls preload="metadata" crossorigin="use-credentials" [src]="outputUrl(project.id, output)"></video>
                    }
                    <a [href]="outputUrl(project.id, output)"
                       [download]="output.relativePath.split('/').pop()"
                       target="_blank">
                      {{ output.type }}
                    </a>
                  }
                </div>
                @if (musicTimeline(project).length) {
                  <details class="score-plan"><summary>Background music plan</summary>
                    @for(shot of musicTimeline(project);track shot.sceneNumber){
                      <div>{{shot.sceneNumber}}. {{shot.sceneTitle}} · {{shot.durationSeconds}}s · <strong>{{shot.musicMood}}</strong> · {{shot.musicSource}}</div>
                    }
                  </details>
                }
                @if(project.timeline?.length){<details class="score-plan"><summary>Shot timing, subtitles and sound checks</summary>
                  @for(shot of project.timeline;track shot.sceneNumber){<div><strong>{{shot.sceneNumber}}. {{shot.sceneTitle}}</strong> · {{shot.durationSeconds}}s
                    @if(shot.audioDuration!==undefined){<small>Planned {{shot.plannedDurationSeconds??shot.durationSeconds}}s · voice {{shot.audioDuration.toFixed(1)}}s · caption timing {{shot.captionTiming??'estimated'}}</small>}
                    @if(shot.timingWarning){<small class="error">{{shot.timingWarning}}</small>}
                    @for(warning of shot.soundCueWarnings??[];track $index){<small class="error">{{warning}}</small>}</div>}
                </details>}
                @if (project.qualityChecks[0]; as quality) {
                  <div class="quality">
                    Quality: {{ quality.passed ? 'Passed' : 'Failed' }}
                    · Video: {{ quality.hasVideo ? 'Yes' : 'No' }}
                    · Audio: {{ quality.hasAudio ? 'Yes' : 'No track (silent output)' }}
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
    video{display:block;max-width:100%;max-height:440px;background:#111827;margin:8px 0}
    .page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}
    h1{margin:0 0 20px}form{display:grid;grid-template-columns:2fr 1fr auto;gap:8px;margin-bottom:14px}
    label{display:grid;gap:5px;font-size:11px;color:#738096}select,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}
    form button,.project-heading button{border:0;background:#6558dc;color:#fff}
    .projects{display:grid;gap:8px}.projects article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}
    .project-heading{display:flex;justify-content:space-between}.project-heading strong,.project-heading small{display:block}
    .project-heading small{color:#738096;margin-top:3px}.project-heading button{border-radius:8px;padding:8px 12px}
    .outputs{display:flex;gap:7px;margin-top:10px}.outputs a{border:1px solid #ddd6fb;border-radius:8px;padding:7px 9px;color:#6258c9;font-size:12px}
    .score-plan{margin-top:12px;color:#536076;font-size:13px}.score-plan div{padding:6px 0;border-bottom:1px solid #eef0f5}.score-plan summary{cursor:pointer;font-weight:600}
    .quality{margin-top:8px;color:#738096;font-size:11px}.error{color:#c64444}.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}
  `],
})
export class ProductionPageComponent {
  musicTimeline(project:RenderProject){return Array.isArray(project.timeline)?project.timeline.filter(shot=>!!shot.musicMood):[];}
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private readonly scope = inject(ProjectScopeService);
  readonly context = inject(ChannelContextService);
  readonly scripts = signal<Script[]>([]);
  readonly projects = signal<RenderProject[]>([]);
  readonly error = signal('');
  readonly cancelling = signal<Set<string>>(new Set());
  readonly selectedProject = signal<{ id: string; title: string; scriptId: string | null } | null>(null);

  readonly form = this.fb.nonNullable.group({
    scriptId: ['', [Validators.required]],
    format: ['landscape', [Validators.required]],
  });

  constructor() {
    effect((onCleanup) => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      const params = this.params();
      this.scripts.set([]);
      this.projects.set([]);
      this.selectedProject.set(null);
      this.error.set('');
      this.form.controls.scriptId.setValue('');
      if (!channelId) return;
      const subscriptions = new Subscription();
      const projectId = params.get('projectId');
      subscriptions.add(this.scope.resolve(channelId, projectId).subscribe({
        next: project => {
          this.selectedProject.set(project);
          const scriptId = projectId ? project?.scriptId ?? null : params.get('scriptId');
          if (projectId && !scriptId) return;
          subscriptions.add(this.http.get<Script[]>(
            `http://localhost:3000/api/v1/channels/${channelId}/scripts`,
            { withCredentials: true },
          ).subscribe({
            next: scripts => {
              const visible = scriptId ? scripts.filter(script => script.id === scriptId) : scripts;
              this.scripts.set(visible);
              if (scriptId && !visible.length) this.error.set('The project script is not available in this channel.');
              if (visible[0]) this.form.controls.scriptId.setValue(visible[0].id);
            },
            error: () => this.error.set('Could not load scripts.'),
          }));
          subscriptions.add(timer(0, 3000).pipe(
            switchMap(() => this.http.get<RenderProject[]>(
              `http://localhost:3000/api/v1/channels/${channelId}/render-projects`,
              { withCredentials: true },
            ).pipe(catchError(() => {
              this.error.set('Could not load render projects. Retrying.');
              return EMPTY;
            }))),
          ).subscribe(projects => {
            this.projects.set(scriptId ? projects.filter(render => render.scriptId === scriptId) : projects);
          }));
        },
        error: () => this.error.set('The video project is not available in this channel.'),
      }));
      onCleanup(() => subscriptions.unsubscribe());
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

  cancelJob(projectId: string, jobId: string): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.cancelling().has(jobId)) return;
    this.error.set('');
    this.cancelling.update((jobs) => new Set(jobs).add(jobId));
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/render-projects/${projectId}/jobs/${jobId}/cancel`,
      {},
      { withCredentials: true, headers: this.headers() },
    ).pipe(finalize(() => this.cancelling.update((jobs) => {
      const next = new Set(jobs);
      next.delete(jobId);
      return next;
    }))).subscribe({
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not cancel the queued render.');
        }
      },
    });
  }

  recoverStoppedJob(projectId: string, jobId: string): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.cancelling().has(jobId)) return;
    if (!window.confirm(
      'Only continue after independently verifying that the worker and all render subprocesses for this job have stopped. ' +
      'This marks the job failed; it does not stop any process. Continue?',
    )) return;
    this.error.set('');
    this.cancelling.update((jobs) => new Set(jobs).add(jobId));
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/render-projects/${projectId}/jobs/${jobId}/recover-stopped`,
      { confirmedStopped: true },
      { withCredentials: true, headers: this.headers() },
    ).pipe(finalize(() => this.cancelling.update((jobs) => {
      const next = new Set(jobs);
      next.delete(jobId);
      return next;
    }))).subscribe({
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not recover the stopped render.');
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
