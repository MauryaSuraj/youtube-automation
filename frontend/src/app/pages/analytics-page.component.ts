import { Component,effect,inject,signal } from '@angular/core';
import { HttpClient,HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';
interface Snapshot {observedAt:string;statistics:Record<string,string|undefined>}
interface Report {startDate:string;endDate:string;averageViewDuration?:number;averageViewPercentage?:number;estimatedMinutesWatched?:number;first30?:{seconds:number;watchRatio:number};retention:{position:number;watchRatio:number}[];retentionUnavailable?:boolean}
interface Manual {startDate:string;endDate:string;ctrPercent?:number;first30Percent?:number;notes?:string}
interface Stats {audienceInsights?:{report?:Report;manual?:Manual;sync?:{status:string;attemptedAt:string;message?:string}};projectId:string;projectTitle:string;youtubeVideoId:string|null;status:string;lastSyncedAt:string|null;statistics:Record<string,string | undefined>;errorMessage:string|null;metricSnapshots?:Snapshot[];remotePublishedAt?:string|null}
@Component({standalone:true,imports:[RouterLink,FormsModule],template:`
<div class="page"><h1>Channel analytics</h1><p>Actual YouTube video statistics from the connected channel. Automatically refreshed approximately every six hours while this application is online and the channel is active. Missing metrics are unavailable, not zero. Recent observations inform future topic research.</p>
@if(error()){<p role="alert">{{error()}}</p>}
<div class="summary"><div><strong>{{rows().length}}</strong><small>Tracked uploads</small></div><div><strong>{{total('viewCount')}}</strong><small>Reported views</small></div><div><strong>{{total('likeCount')}}</strong><small>Reported likes</small></div></div>
@for(row of rows();track row.projectId){<article><h3>{{row.projectTitle}}</h3><p>{{row.status.replaceAll('_',' ')}} · Last successful sync: {{row.lastSyncedAt||'Not yet synchronized'}}</p><p>Views: {{row.statistics['viewCount']??'—'}} · Likes: {{row.statistics['likeCount']??'—'}} · Comments: {{row.statistics['commentCount']??'—'}}</p>
@if(change(row);as c){<p>Observed view change: +{{c.views}} over {{c.hours}} hours</p>}@else{<p>Not enough comparable observations to calculate view change.</p>}
<a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:row.projectId}">Publishing details</a>
@if(row.youtubeVideoId){<button (click)="sync(row)" [disabled]="busy()">Sync counts</button><button (click)="audience(row)" [disabled]="busy()">Fetch watch and retention report</button>
  <small style="display:block;margin:10px 0">Requires YouTube Analytics API and renewed Google consent. Reports can lag; missing values are not zero.</small>
  @if(row.audienceInsights?.sync;as sync){<p>Automatic watch report: {{sync.status}} · {{sync.attemptedAt.slice(0,10)}} {{sync.message??''}}</p>}
  @if(row.audienceInsights?.report;as r){
    <h4>Watch performance · {{r.startDate}} to {{r.endDate}}</h4>
    <p>Average view: {{r.averageViewDuration??'—'}} seconds · {{r.averageViewPercentage??'—'}}% · Watch time: {{r.estimatedMinutesWatched??'—'}} minutes</p>
    @if(r.first30;as intro){<p>Approximate audience watch ratio at {{intro.seconds}}s: {{(intro.watchRatio*100).toFixed(1)}}% (includes rewatches)</p>}
    @if(r.retention.length){<div class="curve" role="img" aria-label="Audience watch ratio across video duration">@for(point of r.retention;track $index){<div [style.height.%]="barHeight(point.watchRatio,r.retention)" [title]="(point.position*100).toFixed(0)+'% of video: '+(point.watchRatio*100).toFixed(1)+'% watch ratio'"></div>}</div><small>Start to end of video · Hover over bars to inspect watch ratio (scale adapts to rewatches).</small>
    @if(drop(r);as dip){<p>Largest adjacent decrease: {{(dip.position*100).toFixed(0)}}% into video ({{(dip.delta*100).toFixed(1)}} percentage points). Review that cut, pacing and audio.</p>}}
    @else{<p>{{r.retentionUnavailable?'Retention request unavailable. Check consent or API access.':'YouTube has not returned retention data.'}}</p>}
  }
  <details><summary>Enter YouTube Studio metrics and editorial feedback</summary>
    @if(row.audienceInsights?.manual;as m){<p>Creator-entered {{m.startDate}} – {{m.endDate}} · CTR {{m.ctrPercent??'—'}}% · First 30s {{m.first30Percent??'—'}}%</p><p>{{m.notes}}</p>}
    <div class="manual"><label>Start date<input type="date" #start [value]="row.audienceInsights?.manual?.startDate??''"></label><label>End date<input type="date" #end [value]="row.audienceInsights?.manual?.endDate??''"></label><label>Thumbnail CTR (%)<input type="number" min="0" max="100" step=".1" #ctr [value]="row.audienceInsights?.manual?.ctrPercent??''"></label><label>Still watching at 30 seconds (%)<input type="number" min="0" max="100" step=".1" #intro [value]="row.audienceInsights?.manual?.first30Percent??''"></label><label>Comment themes / production notes<textarea #notes maxlength="1500" [value]="row.audienceInsights?.manual?.notes??''"></textarea></label></div>
    <button [disabled]="busy()" (click)="saveManual(row,start.value,end.value,ctr.value,intro.value,notes.value)">Save creator-entered metrics</button>
  </details>}
@if(row.errorMessage){<p>{{row.errorMessage}}</p>}</article>}@empty{<p>No uploaded videos to measure yet.</p>}
</div>`,styles:[`.page{padding:28px 32px}.summary{display:flex;gap:12px;flex-wrap:wrap}.summary>div,article{background:white;border:1px solid #e7ebf2;padding:16px;border-radius:10px;margin:10px 0}.summary strong,.summary small{display:block}.summary strong{font-size:25px}.curve{height:110px;display:flex;gap:1px;align-items:flex-end;background:#f5f6fc;padding:6px}.curve>div{flex:1;background:#6558dc;min-width:1px;border-radius:2px 2px 0 0}.manual{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin:12px 0}.manual label{display:grid;gap:4px}.manual input,.manual textarea{padding:7px;border:1px solid #cbd5e1;border-radius:6px}button{padding:8px;margin-left:10px;border:0;border-radius:6px;color:white;background:#6558dc}`]})
export class AnalyticsPageComponent {
 private http=inject(HttpClient);readonly context=inject(ChannelContextService);readonly rows=signal<Stats[]>([]);readonly error=signal('');readonly busy=signal(false);
 constructor(){effect(()=>{this.context.channelVersion();this.rows.set([]);this.load();});}
 private base(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId();}
 load(){const id=this.context.selectedChannelId();if(!id)return;this.http.get<Stats[]>(this.base()+'/publications',{withCredentials:true}).subscribe({next:rows=>{if(id===this.context.selectedChannelId())this.rows.set(rows.filter(r=>r.youtubeVideoId));},error:e=>this.error.set(e.error?.message??'Could not load analytics')});}
 change(row:Stats){const [latest,previous]=row.metricSnapshots??[];if(!latest||!previous)return null;
 const a=latest.statistics['viewCount'],b=previous.statistics['viewCount'];
 const hours=(Date.parse(latest.observedAt)-Date.parse(previous.observedAt))/3600000;
 if(!a||!b||!/^\d+$/.test(a)||!/^\d+$/.test(b)||!Number.isFinite(hours)||hours<1||BigInt(a)<BigInt(b))return null;
 return {views:(BigInt(a)-BigInt(b)).toString(),hours:Math.round(hours*100)/100};}
 total(key:string){const v=this.rows().map(r=>r.statistics[key]).filter((v):v is string=>typeof v==='string'&&/^\d+$/.test(v));return v.length?v.reduce((a,b)=>a+BigInt(b),0n).toString():'—';}
 barHeight(value:number,points:Report['retention']){return Math.max(0,100*value/Math.max(1,...points.map(p=>p.watchRatio)))}
 drop(report:Report){let biggest:{position:number;delta:number}|undefined;for(let i=1;i<report.retention.length;i++){const a=report.retention[i-1],b=report.retention[i],delta=a.watchRatio-b.watchRatio;if(delta>0&&(!biggest||delta>biggest.delta))biggest={position:b.position,delta}}return biggest}
 audience(r:Stats){this.post(r,'audience',{})}
 saveManual(r:Stats,startDate:string,endDate:string,ctr:string,intro:string,notes:string){this.post(r,'audience/manual',{startDate,endDate,...(ctr!==''?{ctrPercent:Number(ctr)}:{}),...(intro!==''?{first30Percent:Number(intro)}:{}),notes})}
 private post(r:Stats,suffix:string,body:unknown){if(this.busy())return;const ch=this.context.selectedChannelId();this.busy.set(true);this.error.set('');this.http.post(this.base()+'/video-projects/'+r.projectId+'/publication/'+suffix,body,{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).subscribe({next:()=>{this.busy.set(false);if(ch===this.context.selectedChannelId())this.load()},error:e=>{this.busy.set(false);if(ch===this.context.selectedChannelId())this.error.set(e.error?.message??'Audience report failed')}})}
 sync(r:Stats){this.post(r,'sync',{})}
}
