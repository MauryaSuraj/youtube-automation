import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, interval } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';

interface Policy {
  enabled:boolean; nextPublishAt:string; intervalHours:number; leadHours:number; lastError:string|null;
  config:{ productionMode:string;workflowMode:string;researchPrompt:string;useYoutubeEvidence:boolean;autoUpload:boolean;requirePackagingReview?:boolean;autoAudienceSync?:boolean;publishMode:string;madeForKids:boolean|null;syntheticContent:boolean };
}
interface Run {
  id:string;plannedDate:string;updatedAt:string;status:string;message:string|null;
  project:null|{id:string;title:string;workflows:Array<{status:string;currentStage:string;message:string|null}>;publication:null|{status:string;youtubeVideoId:string|null;errorMessage:string|null}};
}
interface AutomationState { policy:Policy|null;runs:Run[] }
@Component({standalone:true,imports:[ReactiveFormsModule,RouterLink,DatePipe],template:`
<div class="page"><h1>Channel Automation</h1>
@if(!context.selectedChannelId()){<p>Select a channel first.</p>}@else{
  @if(error()){<p class="error" role="alert">{{error()}}</p>}
  @if(state()?.policy?.lastError;as warning){<p class="error">{{warning}}</p>}
  <section><h2>Production schedule</h2>
  <p>Research → idea → project → script → media → render → SEO → optional YouTube upload.</p>
  <form [formGroup]="form" (ngSubmit)="save()">
    <label class="check"><input type="checkbox" formControlName="enabled"> Enable recurring automation</label>
    <div class="fields"><label>Next publishing slot (device timezone)<input type="datetime-local" formControlName="nextPublishAt"></label>
      <label>Publish every (hours)<input type="number" min="6" max="720" formControlName="intervalHours"></label>
      <label>Start production before slot (hours)<input type="number" min="1" max="168" formControlName="leadHours"></label>
      <label>Video format<select formControlName="productionMode"><option value="VISUAL_STORY">Animated visual story (no narration)</option><option value="NARRATED_STORY">Hindi narrated story</option></select></label>
      <label>Approval mode<select formControlName="workflowMode"><option value="HYBRID">Hybrid – review checkpoints</option><option value="AUTOMATIC">Automatic – validated assets only</option></select></label></div>
    <label>Research directions<textarea rows="3" formControlName="researchPrompt" maxlength="1500"></textarea></label>
    <label class="check"><input type="checkbox" formControlName="useYoutubeEvidence"> Use current YouTube evidence (requires API key)</label>
    <label class="check"><input type="checkbox" formControlName="autoAudienceSync"> Refresh own-channel watch reports daily for future research (requires Analytics OAuth access)</label>
    <label class="check"><input type="checkbox" formControlName="autoUpload"> Automatically upload to connected YouTube channel</label>
    @if(form.controls.autoUpload.value){
      <label class="check"><input type="checkbox" formControlName="requirePackagingReview"> Require final packaging approval before automatic upload</label>
      <div class="fields"><label>Upload visibility<select formControlName="publishMode"><option value="PRIVATE">Private (recommended for first runs)</option><option value="SCHEDULED">Schedule public publishing</option></select></label>
      <label>Audience<select formControlName="audience"><option value="">Choose explicitly</option><option value="yes">Made for kids</option><option value="no">Not made for kids</option></select></label></div>
      <label class="check"><input type="checkbox" formControlName="syntheticContent"> Disclose realistic synthetic content</label>
      <p>Automatic upload requires Automatic approval mode. <a [routerLink]="['/channels',context.selectedChannelId(),'publishing']">Connect YouTube and review upload status</a>.</p>
    }
    <button [disabled]="busy()||form.invalid||!state()">Save schedule</button>
    <button type="button" [disabled]="busy()||!state()?.policy||form.dirty||hasActive()" (click)="runNow()">Start next run now</button>
    <p>Turning off recurrence stops new scheduled projects and future automatic upload decisions, not existing production or a previously queued upload. Missed publishing slots are skipped.</p>
  </form></section>
  <section><h2>Production runs</h2>
    @for(run of state()?.runs??[];track run.id){
      <article><header><strong>{{run.project?.title??'Preparing research'}}</strong><span>{{label(run.status)}}</span></header>
      <p>Target: {{run.plannedDate|date:'medium'}} · {{run.message??'Waiting'}}</p>
      @if(run.project?.workflows?.[0];as workflow){<p>Production: {{label(workflow.status)}} · {{label(workflow.currentStage)}} {{workflow.message??''}}</p>}
      @if(run.project;as project){<a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:project.id}">Open project</a>
        @if(project.publication;as publication){<a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:project.id}">Publishing: {{label(publication.status)}}</a>}}
      @if(run.status==='FAILED'||stale(run)){<button [disabled]="busy()" (click)="retry(run)">Retry run</button>}
      </article>
    }@empty{<p>No automation runs yet.</p>}
  </section>
}
</div>`,styles:[`.page{padding:28px 32px;max-width:1100px}section{background:white;border:1px solid #e7ebf2;border-radius:10px;padding:20px;margin:16px 0}h1,h2{margin-top:0}h2{font-size:19px}.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}label{display:grid;gap:5px;margin:10px 0;color:#536076;font-size:13px}.check{display:flex;align-items:center;gap:8px}input,select,textarea,button{padding:10px;border:1px solid #e0e4ec;border-radius:7px;font:inherit}button{background:#6558dc;color:white;margin:6px 8px 6px 0;cursor:pointer}button:disabled{opacity:.5;cursor:not-allowed}article{border-top:1px solid #e7ebf2;padding:14px 0}article header{display:flex;justify-content:space-between;gap:12px}article header span{color:#6558dc}p{font-size:13px;color:#536076}a{color:#6558dc;margin-right:12px}.error{color:#b42318}`]})
export class AutomationPageComponent {
  readonly context=inject(ChannelContextService);
  private readonly http=inject(HttpClient);private readonly fb=inject(FormBuilder);
  readonly state=signal<AutomationState|null>(null);readonly error=signal('');readonly busy=signal(false);
  private generation=0;
  readonly form=this.fb.nonNullable.group({enabled:[false],nextPublishAt:['',Validators.required],intervalHours:[24,[Validators.min(6),Validators.max(720)]],leadHours:[12,[Validators.min(1),Validators.max(168)]],productionMode:['VISUAL_STORY'],workflowMode:['HYBRID'],researchPrompt:['Find original short visual stories relevant to the channel, with a strong opening and clear payoff.',[Validators.required,Validators.minLength(3)]],useYoutubeEvidence:[false],autoUpload:[false],requirePackagingReview:[true],autoAudienceSync:[false],publishMode:['PRIVATE'],audience:[''],syntheticContent:[true]});
  constructor(){
    effect(()=>{this.context.channelVersion();const id=this.context.selectedChannelId();this.generation++;this.state.set(null);this.error.set('');this.reset(null);if(id)this.refresh(true);});
    interval(8000).pipe(takeUntilDestroyed()).subscribe(()=>{if(this.context.selectedChannelId()&&!this.busy())this.refresh(false);});
  }
  private url(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId()+'/automation';}
  private options(){return {withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})};}
  private dateValue(date:string){const d=new Date(date);return new Date(d.getTime()-d.getTimezoneOffset()*60_000).toISOString().slice(0,16);}
  private reset(p:Policy|null){
    if(p){const {madeForKids,...config}=p.config;this.form.reset({...config,requirePackagingReview:config.requirePackagingReview??false,autoAudienceSync:config.autoAudienceSync??false,enabled:p.enabled,nextPublishAt:this.dateValue(p.nextPublishAt),intervalHours:p.intervalHours,leadHours:p.leadHours,audience:madeForKids===null?'':madeForKids?'yes':'no'});}
    else this.form.reset({enabled:false,nextPublishAt:this.dateValue(new Date(Date.now()+24*3600_000).toISOString()),intervalHours:24,leadHours:12,productionMode:'VISUAL_STORY',workflowMode:'HYBRID',researchPrompt:'Find original short visual stories relevant to the channel, with a strong opening and clear payoff.',useYoutubeEvidence:false,autoUpload:false,requirePackagingReview:true,autoAudienceSync:false,publishMode:'PRIVATE',audience:'',syntheticContent:true});
  }
  private refresh(reset:boolean){const g=this.generation;this.http.get<AutomationState>(this.url(),{withCredentials:true}).subscribe({next:s=>{if(g!==this.generation)return;this.state.set(s);if(reset||!this.form.dirty)this.reset(s.policy);},error:e=>{if(g===this.generation)this.error.set(e.error?.message??'Could not load automation');}});}
  private request(path:string,body:object){const g=this.generation;this.error.set('');this.busy.set(true);this.http.post<AutomationState>(this.url()+path,body,this.options()).pipe(finalize(()=>this.busy.set(false))).subscribe({next:s=>{if(g===this.generation){this.state.set(s);this.reset(s.policy);}},error:e=>{if(g===this.generation)this.error.set(e.error?.message??'Automation action failed');}});}
  save(){if(this.form.invalid)return;const {enabled,nextPublishAt,intervalHours,leadHours,audience,...config}=this.form.getRawValue();const date=new Date(nextPublishAt);
    if(isNaN(date.getTime())||leadHours>intervalHours){this.error.set('Choose a valid date and lead time no greater than the interval');return;}
    if(config.autoUpload&&(config.workflowMode!=='AUTOMATIC'||!audience)){this.error.set('Select Automatic mode and an explicit audience before automatic uploads');return;}
    if(config.autoUpload&&enabled&&!window.confirm('Authorize recurring '+(config.publishMode==='SCHEDULED'?'scheduled public':'private')+' YouTube uploads for the selected channel?'))return;
    this.request('',{enabled,nextPublishAt:date.toISOString(),intervalHours,leadHours,config:{...config,madeForKids:audience===''?null:audience==='yes'}});
  }
  runNow(){if(window.confirm('Start production for the next publishing slot now?'))this.request('/run-now',{});}
  retry(run:Run){if(this.stale(run)&&!window.confirm('Confirm the earlier preparation worker has been stopped before retrying.'))return;this.request('/runs/'+run.id+'/retry',{confirmedStopped:this.stale(run)});}
  hasActive(){return this.state()?.runs.some(r=>['QUEUED','PREPARING','PRODUCING','PUBLISHING'].includes(r.status))??false;}
  stale(run:Run){return run.status==='PREPARING'&&new Date(run.updatedAt).getTime()<Date.now()-15*60_000;}
  label(value:string|null){return value?.replaceAll('_',' ').toLowerCase()??'waiting';}
}
