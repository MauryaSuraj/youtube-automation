import { Component,effect,inject,signal } from '@angular/core';
import { HttpClient,HttpHeaders } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';
interface Snapshot {observedAt:string;statistics:Record<string,string|undefined>}
interface Stats {projectId:string;projectTitle:string;youtubeVideoId:string|null;status:string;lastSyncedAt:string|null;statistics:Record<string,string | undefined>;errorMessage:string|null;metricSnapshots?:Snapshot[];remotePublishedAt?:string|null}
@Component({standalone:true,imports:[RouterLink],template:`
<div class="page"><h1>Channel analytics</h1><p>Actual YouTube video statistics from the connected channel. Automatically refreshed approximately every six hours while this application is online and the channel is active. Missing metrics are unavailable, not zero. Recent observations inform future topic research.</p>
@if(error()){<p role="alert">{{error()}}</p>}
<div class="summary"><div><strong>{{rows().length}}</strong><small>Tracked uploads</small></div><div><strong>{{total('viewCount')}}</strong><small>Reported views</small></div><div><strong>{{total('likeCount')}}</strong><small>Reported likes</small></div></div>
@for(row of rows();track row.projectId){<article><h3>{{row.projectTitle}}</h3><p>{{row.status.replaceAll('_',' ')}} · Last successful sync: {{row.lastSyncedAt||'Not yet synchronized'}}</p><p>Views: {{row.statistics['viewCount']??'—'}} · Likes: {{row.statistics['likeCount']??'—'}} · Comments: {{row.statistics['commentCount']??'—'}}</p>
@if(change(row);as c){<p>Observed view change: +{{c.views}} over {{c.hours}} hours</p>}@else{<p>Not enough comparable observations to calculate view change.</p>}
<a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:row.projectId}">Publishing details</a>
@if(row.youtubeVideoId){<button (click)="sync(row)">Sync from YouTube</button>}
@if(row.errorMessage){<p>{{row.errorMessage}}</p>}</article>}@empty{<p>No uploaded videos to measure yet.</p>}
</div>`,styles:[`.page{padding:28px 32px}.summary{display:flex;gap:12px;flex-wrap:wrap}.summary>div,article{background:white;border:1px solid #e7ebf2;padding:16px;border-radius:10px;margin:10px 0}.summary strong,.summary small{display:block}.summary strong{font-size:25px}button{padding:8px;margin-left:10px;border:0;border-radius:6px;color:white;background:#6558dc}`]})
export class AnalyticsPageComponent {
 private http=inject(HttpClient);readonly context=inject(ChannelContextService);readonly rows=signal<Stats[]>([]);readonly error=signal('');
 constructor(){effect(()=>{this.context.channelVersion();this.rows.set([]);this.load();});}
 private base(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId();}
 load(){const id=this.context.selectedChannelId();if(!id)return;this.http.get<Stats[]>(this.base()+'/publications',{withCredentials:true}).subscribe({next:rows=>{if(id===this.context.selectedChannelId())this.rows.set(rows.filter(r=>r.youtubeVideoId));},error:e=>this.error.set(e.error?.message??'Could not load analytics')});}
 change(row:Stats){const [latest,previous]=row.metricSnapshots??[];if(!latest||!previous)return null;
 const a=latest.statistics['viewCount'],b=previous.statistics['viewCount'];
 const hours=(Date.parse(latest.observedAt)-Date.parse(previous.observedAt))/3600000;
 if(!a||!b||!/^\d+$/.test(a)||!/^\d+$/.test(b)||!Number.isFinite(hours)||hours<1||BigInt(a)<BigInt(b))return null;
 return {views:(BigInt(a)-BigInt(b)).toString(),hours:Math.round(hours*100)/100};}
 total(key:string){const v=this.rows().map(r=>r.statistics[key]).filter((v):v is string=>typeof v==='string'&&/^\d+$/.test(v));return v.length?v.reduce((a,b)=>a+BigInt(b),0n).toString():'—';}
 sync(r:Stats){this.http.post(this.base()+'/video-projects/'+r.projectId+'/publication/sync',{}, {withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).subscribe({next:()=>this.load(),error:e=>this.error.set(e.error?.message??'YouTube sync failed')});}
}
