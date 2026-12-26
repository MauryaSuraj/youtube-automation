import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';

interface Project {id:string;title:string;scriptId:string|null;script?:{status:string}|null}
interface Publication {youtubeVideoId?:string|null;statistics?:Record<string,string>}
@Component({
  standalone:true,imports:[RouterLink],
  template:`
  <div class="page">
    @if(context.selectedChannel();as channel){
      <header class="heading"><div><div class="kicker">CHANNEL OVERVIEW</div><h1>{{channel.name}}</h1><p>{{channel.niche||'No niche set'}} · {{channel.language}} · {{channel.status}}</p></div><a class="primary" [routerLink]="link('video-projects')">+ Video project</a></header>
      @if(error()){<div role="alert" class="notice">{{error()}} <button (click)="refresh.set(refresh()+1)">Retry</button></div>}
      <div class="metrics">
        @for(metric of metrics();track metric.label){<a class="metric" [routerLink]="link(metric.path)"><div><small>{{metric.label}}</small><strong>{{loading()?'…':metric.value}}</strong></div><span class="metric-icon">{{metric.icon}}</span></a>}
      </div>
      <div class="layout">
        <section class="panel"><div class="panel-head"><h2>Production pipeline</h2><a [routerLink]="link('video-projects')">View projects →</a></div>
          @if(loading()){<p>Loading project data…</p>}@else if(!projects().length){<p>No projects yet. Start with research or create a video project.</p>}@else{
            @for(stage of stages();track stage.label){<div class="stage"><div><strong>{{stage.label}}</strong><span>{{stage.count}}</span></div><div class="bar"><span [style.width.%]="stage.count/projects().length*100"></span></div></div>}
          }
          <div class="flow-links"><a [routerLink]="link('research')">Research</a><span>→</span><a [routerLink]="link('video-projects')">Story & shots</a><span>→</span><a [routerLink]="link('media')">Assets</a><span>→</span><a [routerLink]="link('publishing')">Publish</a></div>
        </section>
        <section class="panel"><h2>Production tools</h2><div class="tools">@for(tool of tools;track tool.path){<a [routerLink]="link(tool.path)"><span class="tool-icon">{{tool.icon}}</span><div><strong>{{tool.label}}</strong><small>{{tool.desc}}</small></div><span>›</span></a>}</div></section>
        <section class="panel recent"><div class="panel-head"><h2>Recent projects</h2><a [routerLink]="link('video-projects')">All projects →</a></div>
          @for(project of projects().slice(0,6);track project.id){<a class="project" [routerLink]="link('video-projects')" [queryParams]="{projectId:project.id}"><span class="project-icon">▶</span><strong>{{project.title}}</strong><small>{{project.script?.status?.replaceAll('_',' ')||'No script yet'}}</small><span>›</span></a>}@empty{<p>{{loading()?'Loading…':'No video projects. Create your first project.'}}</p>}</section>
      </div>
    }@else{<section class="panel"><h1>Choose a channel</h1><a routerLink="/channels">My Channels →</a></section>}
  </div>`,
  styles:[`
  :host{display:block}.page{padding:28px 26px 48px;max-width:1550px;margin:auto}.heading{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:24px}.kicker{color:#518086;letter-spacing:1.1px;font-size:10px;font-weight:800}h1{font-size:29px;margin:7px 0 4px;letter-spacing:-.6px}h2{font-size:16px;margin:0}p{color:#6a7f90;font-size:13px;margin:7px 0;line-height:1.6}a{text-decoration:none;color:#137a79}.primary{background:#087c7b;color:#fff;padding:12px 17px;border-radius:9px;font-weight:650;font-size:13px}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:15px;margin-bottom:20px}.metric,.panel{background:white;border:1px solid #e1e9ed;border-radius:14px;padding:20px;box-shadow:0 3px 12px #2e536006}.metric{display:flex;justify-content:space-between;align-items:center;gap:8px;color:inherit;min-width:0}.metric small,.metric strong{display:block}.metric small{font-size:12px;color:#667c8d}.metric strong{font-size:28px;margin-top:9px;overflow-wrap:anywhere}.metric-icon,.tool-icon,.project-icon{display:grid;place-items:center;flex-shrink:0;width:39px;height:39px;background:#e4f3f1;border-radius:10px;color:#097b7a;font-size:20px}.metric:nth-child(2) .metric-icon{background:#edf0ff;color:#5165b7}.metric:nth-child(3) .metric-icon{background:#fff1dd;color:#9b692d}.metric:nth-child(4) .metric-icon{background:#e8eef8;color:#3a6499}.layout{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);gap:20px}.panel-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}.panel-head a{font-size:12px;font-weight:600}.stage{margin:16px 0}.stage>div:first-child{display:flex;justify-content:space-between;font-size:13px;margin-bottom:8px;color:#4f6374}.bar{background:#eaf1f3;height:10px;border-radius:8px;overflow:hidden}.bar span{display:block;height:100%;background:linear-gradient(90deg,#098b86,#65b8b2);border-radius:8px}.flow-links{display:flex;gap:10px;flex-wrap:wrap;border-top:1px solid #e9eff3;padding-top:17px;margin-top:23px;font-size:12px;font-weight:650}.tools{margin-top:14px;display:grid;gap:10px}.tools a,.project{display:flex;align-items:center;gap:12px;color:inherit;padding:10px;border-radius:9px;border:1px solid #edf1f4}.tools a:hover,.project:hover{background:#f1f7f6}.tools div{flex:1}.tools strong,.tools small{display:block}.tools strong,.project strong{font-size:13px}.tools small,.project small{font-size:11px;color:#718393;margin-top:3px}.recent{grid-column:1/-1}.project{margin:9px 0}.project strong{flex:1}.project-icon{width:32px;height:32px;font-size:13px}.notice{background:#fff4e5;padding:12px;margin-bottom:12px;border-radius:8px;color:#755324}.notice button{cursor:pointer;margin-left:8px}.project small{letter-spacing:.3px}
  @media(max-width:1150px){.metrics{grid-template-columns:repeat(2,1fr)}.layout{grid-template-columns:1fr}.recent{grid-column:auto}}@media(max-width:550px){.page{padding:17px}.metrics{grid-template-columns:1fr}.panel{padding:15px}.project{flex-wrap:wrap}}
  `]
})
export class DashboardPageComponent {
  readonly context=inject(ChannelContextService);
  private readonly http=inject(HttpClient);
  readonly projects=signal<Project[]>([]);readonly ideas=signal<unknown[]>([]);readonly publications=signal<Publication[]>([]);
  readonly loading=signal(true);readonly error=signal('');readonly refresh=signal(0);
  readonly tools=[{path:'characters',label:'Character Studio',desc:'Approve cast references',icon:'♟'},{path:'automation',label:'Automation',desc:'Configure your schedule',icon:'⚡'},{path:'approvals',label:'Approvals',desc:'Review production quality',icon:'✓'},{path:'analytics',label:'Analytics',desc:'Study real upload performance',icon:'▥'}];
  constructor(){effect(cleanup=>{const id=this.context.selectedChannelId();this.refresh();this.projects.set([]);this.ideas.set([]);this.publications.set([]);this.error.set('');if(!id){this.loading.set(false);return;}this.loading.set(true);const base='http://localhost:3000/api/v1/channels/'+id,opts={withCredentials:true};const sub=forkJoin({projects:this.http.get<Project[]>(base+'/video-projects',opts),ideas:this.http.get<unknown[]>(base+'/ideas',opts),publications:this.http.get<Publication[]>(base+'/publications',opts)}).subscribe({next:r=>{this.projects.set(r.projects);this.ideas.set(r.ideas);this.publications.set(r.publications);this.loading.set(false)},error:()=>{this.error.set('Could not load channel data.');this.loading.set(false)}});cleanup(()=>sub.unsubscribe())})}
  link(path:string){return ['/channels',this.context.selectedChannelId(),path]}
  metrics(){const pubs=this.publications().filter(p=>p.youtubeVideoId);const views=pubs.map(p=>p.statistics?.['viewCount']).filter((v):v is string=>typeof v==='string'&&/^\d+$/.test(v));const val=views.length?views.reduce((a,b)=>a+BigInt(b),0n).toLocaleString():'—';return [{label:'Video projects',value:this.error()?'—':this.projects().length,path:'video-projects',icon:'▤'},{label:'Research ideas',value:this.error()?'—':this.ideas().length,path:'research',icon:'◎'},{label:'Tracked uploads',value:this.error()?'—':pubs.length,path:'publishing',icon:'↗'},{label:'Reported views',value:val,path:'analytics',icon:'▥'}]}
  stages(){const p=this.projects();return [{label:'Awaiting script',count:p.filter(v=>!v.scriptId).length},{label:'Script not approved',count:p.filter(v=>v.scriptId&&v.script?.status!=='APPROVED').length},{label:'Approved scripts',count:p.filter(v=>v.script?.status==='APPROVED').length}]}
}
