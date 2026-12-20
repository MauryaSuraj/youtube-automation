import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ChannelContextService } from '../channel-context.service';
import { RouterLink } from '@angular/router';

interface Idea { id:string;title:string;description:string;estimatedScore:number;status:string;keywords:Array<{term:string}>;videoProjects:Array<{id:string;title:string}> }
@Component({
  standalone:true,imports:[ReactiveFormsModule,RouterLink],
  template:`<div class="page"><header><p>CHANNEL RESEARCH</p><h1>Research & Ideas</h1></header>
    @if(!context.selectedChannel()){<div class="notice">Select a channel first.</div>}@else{
      <form [formGroup]="form" (ngSubmit)="run()"><input formControlName="prompt" placeholder="What should we research?"><select formControlName="model"><option value="">Configured default</option>@for(model of models();track model.name){<option [value]="model.name">{{model.name}}</option>}</select><button [disabled]="form.invalid||loading()">Generate ideas</button></form>
      @if(error()){<p role="alert">{{error()}}</p>}
      <div class="grid">@for(i of ideas();track i.id){<article><div><strong>{{i.title}}</strong><span>{{i.status}}</span></div><p>{{i.description}}</p><small>Estimated score {{i.estimatedScore}}</small><div class="keywords">@for(k of i.keywords;track k.term){<b>{{k.term}}</b>}</div>@for(project of i.videoProjects;track project.id){<p><a routerLink="/video-projects" [queryParams]="{projectId:project.id}">Open {{project.title}}</a></p>}<a routerLink="/video-projects" [queryParams]="{ideaId:i.id}">Create video project</a></article>}@empty{<div class="empty">No ideas for this channel.</div>}</div>
    }`,
  styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}form{display:grid;grid-template-columns:1fr 180px 170px;gap:8px;margin-bottom:14px}input,select,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}button{border:0;background:#6558dc;color:#fff}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.grid article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}.grid article>div:first-child{display:flex;justify-content:space-between}.grid span{font-size:9px;color:#738096}.grid p{font-size:12px;color:#536076}.keywords{display:flex;flex-wrap:wrap;gap:5px}.keywords b{background:#f1f3f7;border-radius:10px;padding:4px 7px;font-size:9px}.notice,.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`],
})
export class ResearchPageComponent {
  private http=inject(HttpClient);private fb=inject(FormBuilder);readonly context=inject(ChannelContextService);
  readonly ideas=signal<Idea[]>([]);readonly loading=signal(false);readonly models=signal<Array<{name:string}>>([]);readonly error=signal('');
  readonly form=this.fb.nonNullable.group({prompt:['',[Validators.required,Validators.minLength(3)]],model:['']});
  constructor(){this.http.get<Array<{name:string}>>('http://localhost:3000/api/v1/ai/models',{withCredentials:true}).subscribe({next:models=>this.models.set(models),error:()=>this.error.set('Could not load installed Ollama models.')});effect(onCleanup=>{this.context.channelVersion();this.ideas.set([]);const id=this.context.selectedChannelId();if(!id)return;const subscription=this.load(id);onCleanup(()=>subscription.unsubscribe())})}
  load(id:string){return this.http.get<Idea[]>(`http://localhost:3000/api/v1/channels/${id}/ideas`,{withCredentials:true}).subscribe({next:v=>{if(this.context.selectedChannelId()===id)this.ideas.set(v)},error:()=>{if(this.context.selectedChannelId()===id)this.error.set('Could not load ideas.')}})}
  run(){const id=this.context.selectedChannelId();if(!id)return;this.loading.set(true);this.error.set('');const headers=new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()});this.http.post<{ideas:Idea[]}>(`http://localhost:3000/api/v1/channels/${id}/research`,this.form.getRawValue(),{withCredentials:true,headers}).subscribe({next:()=>{this.loading.set(false);if(this.context.selectedChannelId()===id)this.load(id)},error:e=>{this.loading.set(false);if(this.context.selectedChannelId()===id)this.error.set(e.error?.message??'Research generation failed.')}})}
}
