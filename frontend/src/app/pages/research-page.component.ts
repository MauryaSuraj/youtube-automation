import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ChannelContextService } from '../channel-context.service';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

interface Competitor {id:string;name:string;youtubeChannelId:string|null;youtubeUrl:string|null}
interface ResearchRun {id:string;status:string;prompt?:string;errorMessage?:string;progress?:{completed:number;total:number;resumable:boolean}|null;sources:Array<{id:string;title:string;url:string;snippet:string;verified:boolean;sourceType:string}>}
interface Idea { id:string;researchRunId?:string;title:string;description:string;rationale:string;estimatedScore:number;status:string;keywords:Array<{term:string}>;videoProjects:Array<{id:string;title:string}> }
@Component({
  standalone:true,imports:[ReactiveFormsModule,RouterLink],
  template:`<div class="page"><header><p>CHANNEL RESEARCH</p><h1>Research & Ideas</h1></header>
    @if(!context.selectedChannel()){<div class="notice">Select a channel first.</div>}@else{
      <form [formGroup]="form" (ngSubmit)="run()"><textarea rows="3" formControlName="prompt" placeholder="Describe your audience, story themes or research ideas"></textarea><select formControlName="mode" aria-label="Research format"><option value="detailed-horror">Detailed horror concepts (15 ranked ideas)</option><option value="standard">Standard topic research (6–10 ideas)</option></select><select formControlName="model"><option value="">Configured default</option>@for(model of models();track model.name){<option [value]="model.name">{{model.name}}</option>}</select><label><input type="checkbox" formControlName="useYoutubeEvidence">Use current YouTube evidence (API key)</label><button [disabled]="form.invalid||loading()">{{loading()?'Generating ideas…':'Generate ideas'}}</button></form>
      @if(error()){<p role="alert">{{error()}}</p>}
      @if(loading()){<p class="notice" role="status">@if(activeProgress();as progress){Saved {{progress.completed}} of {{progress.total}} concepts. {{progress.completed===progress.total?"Finalizing rankings…":"Generating the next concept…"}} <progress [value]="progress.completed" [max]="progress.total"></progress>}@else{Preparing research…}</p>}
      <section><h2>Tracked channels</h2>
      <form [formGroup]="competitorForm" (ngSubmit)="addCompetitor()"><input formControlName="name" placeholder="Channel name" aria-label="Channel name"><input formControlName="youtubeChannelId" placeholder="YouTube UC… channel ID" aria-label="YouTube channel ID"><button [disabled]="competitorForm.invalid||loading()">Add tracked channel</button></form>
      @for(c of competitors();track c.id){<p>{{c.name}} · {{c.youtubeChannelId??'ID missing'}} <button (click)="removeCompetitor(c.id)" [disabled]="loading()">Remove</button></p>}
      <p>Use the actual YouTube channel ID (starts with UC), not the @handle. Evidence is collected only when live research is enabled.</p></section>
      <section><h2>Research runs & evidence</h2><button type="button" (click)="refresh()" [disabled]="loading()">Refresh runs</button>@for(run of runs();track run.id){<details><summary>{{run.status}} · {{run.sources.length}} sources @if(run.progress){· {{run.progress.completed}}/{{run.progress.total}} concepts saved}</summary>
        @if(run.errorMessage){<p role="alert">{{run.errorMessage}}</p>}
        @if(run.progress?.resumable){<button type="button" (click)="resume(run)" [disabled]="loading()">Resume research ({{run.progress?.completed}}/{{run.progress?.total}} saved)</button>}
        @if(run.status==='RUNNING'&&run.progress&&!loading()){<p>One concept is running. Refresh when it finishes before resuming.</p>}
        @for(source of run.sources;track source.id){<p><strong>{{source.verified?'Verified API snapshot':'Manual source'}}</strong> · <a [href]="source.url" target="_blank" rel="noopener">{{source.title}}</a></p><small>{{source.snippet}}</small>}</details>}</section>
      <label>Ideas from<select [value]="selectedRun()" (change)="selectedRun.set($any($event.target).value)"><option value="">All research runs</option>@for(run of runs();track run.id){@if(run.status==='COMPLETED'){<option [value]="run.id">{{(run.prompt||'Research run').slice(0,80)}}</option>}}</select></label>
      <div class="grid">@for(i of visibleIdeas();track i.id){<article><div><strong>{{i.title}}</strong><span>{{i.status}}</span></div>@if(i.rationale.startsWith('Rank ')){<p><strong>{{i.rationale.split('\\n')[0]}}</strong></p>}<p class="preserve">{{i.description}}</p><small>Estimated score {{i.estimatedScore}} / 100 (not actual views)</small><details><summary>Ranking, audience potential & thumbnail</summary><p class="preserve">{{i.rationale}}</p></details><div class="keywords">@for(k of i.keywords;track k.term){<b>{{k.term}}</b>}</div>@for(project of i.videoProjects;track project.id){<p><a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:project.id}">Open {{project.title}}</a></p>}<a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ideaId:i.id}">Create video project</a></article>}@empty{<div class="empty">No ideas for this channel.</div>}</div>
    }`,
  styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}form{display:grid;grid-template-columns:1fr 180px 170px;gap:8px;margin-bottom:14px}input,textarea,select,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}button{border:0;background:#6558dc;color:#fff}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.grid article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}.grid article>div:first-child{display:flex;justify-content:space-between}.grid span{font-size:9px;color:#738096}.grid p{font-size:13px;color:#536076;line-height:1.55}.preserve{white-space:pre-wrap}form textarea{grid-column:1/-1;resize:vertical;font:inherit}.grid article details{margin:10px 0} @media(max-width:900px){.grid{grid-template-columns:1fr}form{grid-template-columns:1fr}}.keywords{display:flex;flex-wrap:wrap;gap:5px}.keywords b{background:#f1f3f7;border-radius:10px;padding:4px 7px;font-size:9px}.notice,.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`],
})
export class ResearchPageComponent {
  private http=inject(HttpClient);private fb=inject(FormBuilder);readonly context=inject(ChannelContextService);
  readonly competitors=signal<Competitor[]>([]);readonly competitorForm=this.fb.nonNullable.group({name:['',Validators.required],youtubeChannelId:['',[Validators.required,Validators.pattern(/^UC[A-Za-z0-9_-]{22}$/)]]});
  readonly ideas=signal<Idea[]>([]);readonly selectedRun=signal('');readonly visibleIdeas=computed(()=>this.ideas().filter(i=>!this.selectedRun()||i.researchRunId===this.selectedRun()));readonly runs=signal<ResearchRun[]>([]);readonly loading=signal(false);readonly models=signal<Array<{name:string}>>([]);readonly error=signal('');readonly activeProgress=signal<ResearchRun['progress']>(null);private destroyed=false;
  readonly form=this.fb.nonNullable.group({prompt:['',[Validators.required,Validators.minLength(3),Validators.maxLength(2000)]],mode:['standard'],model:[''],useYoutubeEvidence:[false]});
  constructor(){inject(DestroyRef).onDestroy(()=>this.destroyed=true);this.http.get<Array<{name:string}>>('http://localhost:3000/api/v1/ai/models',{withCredentials:true}).subscribe({next:models=>this.models.set(models),error:()=>this.error.set('Could not load installed Ollama models.')});effect(onCleanup=>{this.context.channelVersion();this.ideas.set([]);this.selectedRun.set('');this.runs.set([]);this.competitors.set([]);const id=this.context.selectedChannelId();if(!id)return;this.form.patchValue({mode:/horror|भूत|डर|हॉरर/i.test(this.context.selectedChannel()?.niche??'')?'detailed-horror':'standard'});this.loadCompetitors(id);const subscription=this.load(id);onCleanup(()=>subscription.unsubscribe())})}
  private loadCompetitors(id:string){this.http.get<Competitor[]>(`http://localhost:3000/api/v1/channels/${id}/competitors`,{withCredentials:true}).subscribe({next:c=>{if(this.context.selectedChannelId()===id)this.competitors.set(c)},error:()=>{if(this.context.selectedChannelId()===id)this.error.set('Could not load tracked channels')}});}
  addCompetitor(){const id=this.context.selectedChannelId();if(!id||this.competitorForm.invalid)return;this.http.post(`http://localhost:3000/api/v1/channels/${id}/competitors`,this.competitorForm.getRawValue(),{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).subscribe({next:()=>{if(this.context.selectedChannelId()===id){this.competitorForm.reset();this.loadCompetitors(id)}},error:e=>this.error.set(e.error?.message??'Could not add tracked channel')});}
  removeCompetitor(competitorId:string){const id=this.context.selectedChannelId();if(!id||!window.confirm('Remove this tracked channel?'))return;this.http.delete(`http://localhost:3000/api/v1/channels/${id}/competitors/${competitorId}`,{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).subscribe({next:()=>this.loadCompetitors(id),error:e=>this.error.set(e.error?.message??'Could not remove tracked channel')});}
  load(id:string){this.http.get<ResearchRun[]>(`http://localhost:3000/api/v1/channels/${id}/research`,{withCredentials:true}).subscribe({next:r=>{if(this.context.selectedChannelId()===id){this.runs.set(r);this.selectedRun.set(r.find(run=>run.status==='COMPLETED')?.id??'')}},error:()=>{}});return this.http.get<Idea[]>(`http://localhost:3000/api/v1/channels/${id}/ideas`,{withCredentials:true}).subscribe({next:v=>{if(this.context.selectedChannelId()===id)this.ideas.set(v)},error:()=>{if(this.context.selectedChannelId()===id)this.error.set('Could not load ideas.')}})}
  refresh(){const id=this.context.selectedChannelId();if(id)this.load(id)}
  async run(){
    const id=this.context.selectedChannelId();if(!id||this.loading()||this.form.invalid)return;
    this.loading.set(true);this.error.set('');this.activeProgress.set(null);
    const headers=new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()});
    try{
      const initial=await firstValueFrom(this.http.post<ResearchRun>(`http://localhost:3000/api/v1/channels/${id}/research`,{...this.form.getRawValue(),incremental:true},{withCredentials:true,headers}));
      await this.finishRun(id,initial,headers);
    }catch(e:any){if(!this.destroyed&&this.context.selectedChannelId()===id)this.error.set(e.error?.message??'Research generation failed. Refresh research runs to resume.');
    }finally{this.loading.set(false);if(!this.destroyed&&this.context.selectedChannelId()===id)this.load(id)}
  }
  async resume(run:ResearchRun){
    const id=this.context.selectedChannelId();if(!id||this.loading()||!run.progress?.resumable)return;
    this.loading.set(true);this.error.set('');
    try{await this.finishRun(id,run,new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()}))}
    catch(e:any){if(!this.destroyed&&this.context.selectedChannelId()===id)this.error.set(e.error?.message??'Research generation failed. Refresh research runs to resume.')}
    finally{this.loading.set(false);if(!this.destroyed&&this.context.selectedChannelId()===id)this.load(id)}
  }
  private async finishRun(id:string,run:ResearchRun,headers:HttpHeaders){
    this.activeProgress.set(run.progress??null);
    while(run.progress?.resumable&&!this.destroyed&&this.context.selectedChannelId()===id){
      run=await firstValueFrom(this.http.post<ResearchRun>(`http://localhost:3000/api/v1/channels/${id}/research/${run.id}/continue`,{},{withCredentials:true,headers}));
      this.activeProgress.set(run.progress??null);
    }
  }
}
