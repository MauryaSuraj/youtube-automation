import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ChannelContextService } from '../channel-context.service';
import { VideoProjectContextService } from '../video-project-context.service';
import { ActivatedRoute, RouterLink } from '@angular/router';
interface Script {productionMode?:string;id:string;title:string;language:string;version:number;status:string;content:{summary:string;qualityWarnings?:string[];scenes:Array<{sceneNumber:number;sceneTitle:string;narration:string;visualDescription:string;motionPrompt?:string;animationDirection?:string;durationSeconds:number}>}}
interface Project { id: string; title: string; scriptId: string | null }
@Component({standalone:true,imports:[ReactiveFormsModule,RouterLink],template:`<div class="page"><header><p>AI SCRIPT STUDIO</p><h1>Script Studio</h1></header>
@if(!context.selectedChannel()){<div class="notice">Select a channel first.</div>}@else{
@if(project();as p){<p class="notice">Generating for video project: {{p.title}}. <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:p.id}">Return to project</a>@if(p.scriptId){<span> This project already has a script.</span>}</p>}
@if(projectError()){<p role="alert">{{projectError()}}</p>}
<form [formGroup]="form" (ngSubmit)="generate()"><input formControlName="topic" placeholder="Script topic"><textarea formControlName="instructions" placeholder="Creative direction"></textarea><select formControlName="model"><option value="">Configured default</option>@for(model of models();track model.name){<option [value]="model.name">{{model.name}}</option>}</select><button [disabled]="form.invalid||loading()||(projectId()&&(!project()||!!project()?.scriptId))">{{loading()?'Generating...':'Generate script'}}</button></form>
@if(error()){<p role="alert">{{error()}}</p>}
<div class="layout"><section><h2>Scripts</h2>@for(s of scripts();track s.id){<button class="script-row" (click)="selected.set(s)"><strong>{{s.title}}</strong><small>v{{s.version}} · {{s.status}}</small></button>}@empty{<div class="empty">No scripts for this channel.</div>}</section>
@if(selected();as s){<section class="detail"><h2>{{s.title}}</h2><p>{{s.content.summary}}</p>@for(warning of s.content.qualityWarnings ?? [];track warning){<p role="alert">{{warning}}</p>}<div class="scenes">@for(sc of s.content.scenes;track sc.sceneNumber){<article><strong>{{sc.sceneNumber}}. {{sc.sceneTitle}}</strong><small>{{sc.durationSeconds}} sec</small>@if(s.productionMode==='VISUAL_STORY'){<p>{{sc.visualDescription}}</p><p>Motion: {{sc.motionPrompt || sc.animationDirection}}</p>}@else{<p>{{sc.narration}}</p>}</article>}</div></section>}</div>}
</div>`,styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}form{display:grid;grid-template-columns:1fr 2fr 180px auto;gap:8px;margin-bottom:14px}input,textarea,select,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}button{border:0;background:#6558dc;color:#fff}.layout{display:grid;grid-template-columns:260px 1fr;gap:12px}.layout>section{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}.script-row{display:grid;width:100%;text-align:left;margin:6px 0;background:#f7f8fb;border:1px solid #e7ebf2}.script-row small{color:#738096}.detail p{color:#536076}.scenes{display:grid;gap:8px}.scenes article{border:1px solid #e7ebf2;border-radius:8px;padding:10px}.scenes small{color:#738096}.scenes p{font-size:12px}.notice,.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`]})
export class StudioPageComponent {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly projectContext = inject(VideoProjectContextService);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private contextVersion = 0;
  readonly context = inject(ChannelContextService);
  readonly scripts = signal<Script[]>([]);
  readonly selected = signal<Script | null>(null);
  readonly models = signal<Array<{name: string}>>([]);
  readonly project = signal<Project | null>(null);
  readonly projectId = signal('');
  readonly projectError = signal('');
  readonly error = signal('');
  readonly loading = signal(false);
  readonly form = this.fb.nonNullable.group({
    topic: ['', [Validators.required, Validators.minLength(3)]], instructions: [''], model: [''],
  });

  constructor() {
    this.http.get<Array<{name: string}>>('http://localhost:3000/api/v1/ai/models', { withCredentials: true })
      .subscribe({ next: models => this.models.set(models), error: () => this.error.set('Could not load installed Ollama models.') });
    effect(() => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      const params = this.params();
      const projectId = params.get('projectId') ?? '';
      const version = ++this.contextVersion;
      this.projectId.set(projectId);
      this.project.set(null);
      this.projectError.set('');
      this.error.set('');
      this.scripts.set([]);
      this.selected.set(null);
      if (!channelId) return;
      if (projectId) {
        this.http.get<Project>(`http://localhost:3000/api/v1/channels/${channelId}/video-projects/${projectId}`, { withCredentials: true })
          .subscribe({
            next: project => {
              if (this.contextVersion !== version) return;
              this.project.set(project);
              this.projectContext.select(channelId, project.id, project.title);
              this.form.controls.topic.setValue(project.title);
              if (project.scriptId) this.load(channelId, version, project.scriptId, true);
            },
            error: () => {
              if (this.contextVersion === version) this.projectError.set('The video project is not available in this channel.');
            },
          });
      } else {
        this.load(channelId, version, params.get('scriptId') ?? undefined);
      }
    });
  }

  private load(channelId: string, version: number, requested?: string, projectOnly = false): void {
    this.http.get<Script[]>(`http://localhost:3000/api/v1/channels/${channelId}/scripts`, { withCredentials: true })
      .subscribe({
        next: scripts => {
          if (this.contextVersion !== version) return;
          const visible = projectOnly ? scripts.filter(script => script.id === requested) : scripts;
          this.scripts.set(visible);
          const match = requested ? visible.find(script => script.id === requested) : visible[0];
          this.selected.set(match ?? null);
          if (requested && !match) this.error.set('The project script is not available in this channel.');
        },
        error: () => { if (this.contextVersion === version) this.error.set('Could not load scripts.'); },
      });
  }

  generate(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.projectId();
    if (!channelId || this.form.invalid || this.loading() ||
        (projectId && (!this.project() || this.project()?.scriptId))) return;
    const version = this.contextVersion;
    this.loading.set(true);
    this.error.set('');
    this.http.post<Script>(`http://localhost:3000/api/v1/channels/${channelId}/scripts/generate`, {
      ...this.form.getRawValue(), ...(projectId ? { projectId } : {}),
    }, { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) })
      .subscribe({
        next: script => {
          this.loading.set(false);
          if (this.contextVersion !== version) return;
          if (projectId) this.project.update(project => project ? { ...project, scriptId: script.id } : null);
          this.selected.set(script);
          this.load(channelId, version, script.id, Boolean(projectId));
        },
        error: error => {
          this.loading.set(false);
          if (this.contextVersion === version) this.error.set(error.error?.message ?? 'Script generation failed.');
        },
      });
  }
}
