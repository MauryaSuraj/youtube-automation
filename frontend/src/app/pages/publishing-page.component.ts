import {ResearchStrategyComponent,ResearchStrategy} from './research-strategy.component';
import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval, forkJoin, finalize } from 'rxjs';

interface Publication {researchStrategy?:ResearchStrategy;
  projectId: string; renderProjectId: string; status: string; metadataSource: string; metadata: { title: string; description: string; tags: string[]; categoryId: string };
  youtubeVideoId: string | null; publishAt: string | null; errorMessage: string | null; resumable: boolean; thumbnailStatus?: string;
}
@Component({ standalone: true, imports: [ReactiveFormsModule, RouterLink,ResearchStrategyComponent], template: `
<div class="page"><h1>Publishing &amp; SEO</h1>
@if (!context.selectedChannelId()) { <p>Select a channel first.</p> } @else {
  <section><h2>YouTube connection</h2>
    @if (connection()?.connection; as account) { <p>Connected: {{account.channelTitle}} · {{account.youtubeChannelId}}</p><button (click)="disconnect()" [disabled]="busy()">Disconnect locally</button> }
    @else { <p>Connect the exact YouTube channel. Configure OAuth environment variables first.</p><button (click)="connect()" [disabled]="busy() || !connection()?.configured">Connect YouTube</button> }
  </section>
  @if(error()){<p role="alert" class="error">{{error()}}</p>}
  <label>Video project<select [value]="selectedId()" (change)="select($any($event.target).value)">
    <option value="">Select a project</option>
    @for(project of projects();track project.id){<option [value]="project.id">{{project.title}}</option>}
  </select></label>
  @if(selectedId()){
    <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:selectedId()}">Back to video project</a>
    @if (publication(); as p) {
      <section><h2>{{p.status.replaceAll('_',' ')}}</h2><p>SEO source: {{p.metadataSource}}</p>
        @if(p.errorMessage){<p class="error">{{p.errorMessage}}</p>}
        <div class="preview"><video controls preload="metadata" crossorigin="use-credentials" [src]="output(p,'MP4')"></video>
          <img [src]="output(p,'THUMBNAIL')" crossorigin="use-credentials" alt="Generated thumbnail frame"></div>
        <p>The thumbnail is an extracted approved video frame. When an approved script includes a research thumbnail direction, the renderer attempts to select a matching early shot. Review it before upload. For Shorts, custom thumbnail upload is not guaranteed.</p><research-strategy [strategy]="p.researchStrategy"/>
        <form [formGroup]="metadata" (ngSubmit)="save()">
          <label>Title<input formControlName="title" maxlength="100"></label>
          <label>Description<textarea rows="7" formControlName="description"></textarea></label>
          <label>Relevant tags (comma separated)<input formControlName="tags"></label>
          <label>Category ID<input formControlName="categoryId"></label>
          <button [disabled]="busy() || metadata.invalid || !editable(p)">Save SEO metadata</button>
        </form>
        @if(editable(p)){
          <form [formGroup]="publishForm" (ngSubmit)="queue()"><h3>Upload settings</h3>
            <label>Audience<select formControlName="audience"><option value="">Choose audience</option><option value="yes">Made for kids</option><option value="no">Not made for kids</option></select></label>
            <label><input type="checkbox" formControlName="syntheticContent"> Disclose realistic altered or synthetic content</label>
            <label>Visibility<select formControlName="mode"><option value="PRIVATE">Private upload</option><option value="SCHEDULED">Schedule public publishing</option></select></label>
            @if(publishForm.controls.mode.value === 'SCHEDULED'){
              <label>Scheduled time (your device timezone)<input type="datetime-local" formControlName="publishAt"></label>
              <p>Google may restrict unverified API projects to private uploads. Review the returned status.</p>
            }
            <button [disabled]="busy() || publishForm.invalid || !connection()?.connection || metadata.dirty">Queue YouTube upload</button>
            @if(metadata.dirty){<small>Save metadata before uploading.</small>}
          </form>
        }
        @if(p.status==='QUEUED'&&!p.resumable){<button (click)="action('cancel')" [disabled]="busy()">Cancel queued upload</button>}
        @if(p.status==='NEEDS_RECONCILIATION'||p.status==='UPLOADING'){
          <p>If upload was interrupted, check YouTube Studio before resuming. No new video is created when resuming a saved session.</p>
          <button [disabled]="busy()" (click)="resume()">Recover stopped upload</button>
          @if(p.status==='NEEDS_RECONCILIATION'){<label>Existing YouTube video ID<input [formControl]="remoteId"></label><button [disabled]="busy()||!remoteId.value" (click)="action('reconcile',{videoId:remoteId.value})">Reconcile existing upload</button>}
        }
        @if(p.youtubeVideoId){<a [href]="'https://www.youtube.com/watch?v='+p.youtubeVideoId" target="_blank" rel="noopener">Open on YouTube</a>
          <button (click)="action('sync')" [disabled]="busy()">Refresh remote status</button>}
        @if(p.thumbnailStatus){<p>Thumbnail: {{p.thumbnailStatus}}</p>}
      </section>
    } @else { <p>Complete the final render to prepare SEO automatically.</p><button (click)="action('prepare')" [disabled]="busy()">Prepare SEO from final render</button> }
  }
}
</div>`, styles:[`.page{padding:28px 32px;max-width:1150px}section{background:white;padding:18px;border:1px solid #e7ebf2;border-radius:10px;margin:14px 0}label{display:grid;gap:5px;margin:9px 0;color:#536076}input,select,textarea,button{padding:10px;border:1px solid #e0e4ec;border-radius:7px}button{background:#6558dc;color:white;margin:6px 6px 6px 0;cursor:pointer}button:disabled{opacity:.5}.error{color:#b42318}.preview{display:flex;gap:12px;flex-wrap:wrap}.preview video,.preview img{max-width:100%;max-height:300px;background:#111827}form{margin-top:12px}a{color:#6558dc}`] })
export class PublishingPageComponent {
  private readonly http=inject(HttpClient); private readonly fb=inject(FormBuilder); private readonly route=inject(ActivatedRoute);
  readonly context=inject(ChannelContextService);
  readonly projects=signal<Array<{id:string;title:string}>>([]); readonly selectedId=signal(''); readonly publication=signal<Publication|null>(null);
  readonly connection=signal<{configured:boolean;connection:null|{youtubeChannelId:string;channelTitle:string}}|null>(null);
  readonly error=signal(''); readonly busy=signal(false); private generation=0;
  readonly metadata=this.fb.nonNullable.group({title:['',[Validators.required,Validators.maxLength(100)]],description:['',Validators.required],tags:[''],categoryId:['24',Validators.required]});
  readonly publishForm=this.fb.nonNullable.group({audience:['',Validators.required],syntheticContent:[true],mode:['PRIVATE'],publishAt:['']});
  readonly remoteId=this.fb.nonNullable.control('');
  constructor(){
    effect(()=>{this.context.channelVersion();const id=this.context.selectedChannelId();this.generation++;this.projects.set([]);this.selectedId.set('');this.publication.set(null);this.connection.set(null);if(id)this.load(id);});
    interval(5000).pipe(takeUntilDestroyed()).subscribe(()=>{if(this.publication()&&['QUEUED','UPLOADING','SCHEDULED'].includes(this.publication()!.status))this.refresh();});
  }
  private root(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId();}
  private headers(){return {withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})};}
  private url(){return this.root()+'/video-projects/'+this.selectedId()+'/publication';}
  private load(id:string){const version=this.generation;
    forkJoin({projects:this.http.get<Array<{id:string;title:string}>>(this.root()+'/video-projects',{withCredentials:true}), connection:this.http.get<NonNullable<ReturnType<typeof this.connection>>>(this.root()+'/youtube',{withCredentials:true})}).subscribe({next:r=>{if(this.generation!==version)return;this.projects.set(r.projects);this.connection.set(r.connection);const selected=this.route.snapshot.queryParamMap.get('projectId');this.select(r.projects.find(p=>p.id===selected)?.id??r.projects[0]?.id??'');},error:e=>this.error.set(e.error?.message??'Could not load publishing')});
  }
  select(id:string){this.selectedId.set(id);this.publication.set(null);this.metadata.reset();this.publishForm.reset();this.error.set('');this.refresh(true);}
  refresh(reset=false){const id=this.selectedId(),version=this.generation;if(!id)return;this.http.get<Publication|null>(this.url(),{withCredentials:true}).subscribe({next:p=>{if(version!==this.generation||id!==this.selectedId())return;const prior=this.publication();this.publication.set(p);if(p&&(reset||!prior||!this.metadata.dirty))this.metadata.reset({...p.metadata,tags:p.metadata.tags.join(', ')});},error:e=>{if(version===this.generation)this.error.set(e.error?.message??'Could not load publication');}});}
  editable(p:Publication){return ['DRAFT','READY','FAILED'].includes(p.status)&&!p.resumable&&!p.youtubeVideoId;}
  output(p:Publication,type:string){return this.root()+'/render-projects/'+p.renderProjectId+'/outputs/'+type;}
  connect(){this.busy.set(true);this.http.post<{url:string}>(this.root()+'/youtube/connect',{},this.headers()).pipe(finalize(()=>this.busy.set(false))).subscribe({next:r=>window.location.assign(r.url),error:e=>this.error.set(e.error?.message??'Connection failed')});}
  disconnect(){if(!window.confirm('Disconnect the local token for this YouTube channel? Existing uploads stay on YouTube.'))return;this.http.post(this.root()+'/youtube/disconnect',{},this.headers()).subscribe({next:()=>this.load(this.context.selectedChannelId()!),error:e=>this.error.set(e.error?.message??'Disconnect failed')});}
  save(){const m=this.metadata.getRawValue();this.action('metadata',{...m,tags:m.tags.split(',').map(t=>t.trim()).filter(Boolean)});}
  queue(){const f=this.publishForm.getRawValue();if(this.publishForm.invalid||this.metadata.dirty)return;
    const date=f.mode==='SCHEDULED'?new Date(f.publishAt):null;
    if(date&&isNaN(date.getTime())){this.error.set('Choose a valid scheduled date');return;}
    if(!window.confirm(f.mode==='SCHEDULED'?'Queue this video for scheduled public publishing?':'Upload this video privately to the connected YouTube channel?'))return;
    this.action('queue',{madeForKids:f.audience==='yes',syntheticContent:f.syntheticContent,mode:f.mode,...(date?{publishAt:date.toISOString()}:{})});}
  resume(){if(window.confirm('Confirm the previous upload worker is stopped. Resume its existing session rather than creating another upload?'))this.action('resume',{confirmedStopped:true});}
  action(action:string,body:object={}){if(this.busy())return;const id=this.selectedId(),version=this.generation;this.error.set('');this.busy.set(true);
    this.http.post<Publication>(this.url()+'/'+action,body,this.headers()).pipe(finalize(()=>this.busy.set(false))).subscribe({next:()=>{if(id===this.selectedId()&&version===this.generation){this.metadata.markAsPristine();this.refresh(true);}},error:e=>{if(version===this.generation)this.error.set(e.error?.message??'Publishing action failed');}});}
}
