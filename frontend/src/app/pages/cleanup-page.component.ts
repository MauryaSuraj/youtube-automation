import { Component, computed, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';

const categories=[
  {id:'research',label:'Empty & failed research'},
  {id:'ideas',label:'Unused ideas'},
  {id:'calendar',label:'Cancelled calendar entries'},
  {id:'projects',label:'Unapproved video projects'},
  {id:'scripts',label:'Unused draft scripts'},
  {id:'characters',label:'Unused draft characters'},
  {id:'media',label:'Failed media attempts'},
  {id:'renders',label:'Failed renders'},
] as const;
type Category=typeof categories[number]['id'];
interface CleanupItem {category:Category;id:string;title:string;status:string;detail:string;updatedAt:string;stamp:string}
interface CleanupPreview {
  channel:{id:string;name:string};
  counts:Record<Category,number>;items:CleanupItem[];blockers:string[];limit:number;previewLimitPerCategory:number;
}
const key=(item:CleanupItem)=>item.category+':'+item.id;

@Component({
 standalone:true,imports:[RouterLink],
 template:`
 <div class="page">
   <header class="heading"><div><h1>Channel cleanup</h1><p>{{context.selectedChannel()?.name}} · Remove unwanted drafts and failed attempts.</p></div>
   <a [routerLink]="['/channels',context.selectedChannelId(),'media-cleanup']">Media & Storage Cleanup</a><button class="secondary" (click)="refresh()" [disabled]="loading()||deleting()">Refresh preview</button></header>
   <div class="notice"><strong>Protected content</strong><p>Approved and published work, active jobs, linked production history, existing media files, AI models, and channel settings are not removed. Stop generation and close other editing tabs before cleanup. Only the records you select will be deleted.</p></div>
   @if(error()){<p class="error" role="alert">{{error()}}</p>}
   @if(message()){<p class="success" role="status">{{message()}}</p>}
   @if(loading()){<p role="status">Checking this channel…</p>}
   @if(preview();as data){
     <div class="stats">
       @for(c of categories;track c.id){
         <button type="button" class="stat" [class.active]="filter()===c.id" (click)="filter.set(filter()===c.id?'all':c.id)">
           <span>{{c.label}}</span><strong>{{data.counts[c.id]||0}}</strong>
         </button>
       }
     </div>
     @if(data.blockers.length){
       <div class="warning" role="alert"><strong>Cleanup is temporarily blocked.</strong>
       @for(blocker of data.blockers;track blocker){<p>{{blocker}}</p>}<p>Wait for jobs to finish or use the existing recovery controls. Refresh this preview afterward.</p></div>
     }
     <section class="list">
       <div class="toolbar">
         <div><h2>Eligible records</h2><span>{{visible().length}} shown · {{selected().size}} selected ({{data.limit}} max)</span></div>
         <label class="search"><span>Search</span><input [value]="search()" (input)="search.set($any($event.target).value)" placeholder="Search title or type"></label>
         <label><span>Category</span><select [value]="filter()" (change)="filter.set($any($event.target).value)">
           <option value="all">All categories</option>@for(c of categories;track c.id){<option [value]="c.id">{{c.label}}</option>}
         </select></label>
         <button class="secondary" (click)="selectVisible()" [disabled]="deleting()||!visible().length||selected().size>=data.limit">Select shown (up to {{data.limit}})</button>
         <button class="secondary" (click)="clearSelection()" [disabled]="deleting()||!selected().size">Clear selection</button>
       </div>
       @if(hasMore()){<p class="hint">The preview shows up to {{data.previewLimitPerCategory}} records per category. Refresh after deleting to see more.</p>}
       @if(!visible().length){<p class="empty">No eligible records in this view. Linked, approved, active or file-bearing records are protected.</p>}
       @else{
         <div class="table-scroll"><table><thead><tr><th>Select</th><th>Record</th><th>Category / status</th><th>What will be removed</th><th>Last updated</th></tr></thead><tbody>
         @for(item of visible();track item.category+':'+item.id){
           <tr [class.chosen]="isSelected(item)"><td><input type="checkbox" [checked]="isSelected(item)" [disabled]="deleting()||(!isSelected(item)&&selected().size>=data.limit)" [attr.aria-label]="'Select '+item.title" (change)="toggle(item,$any($event.target).checked)"></td>
             <td><strong>{{item.title}}</strong></td><td><span>{{label(item.category)}}</span><small>{{item.status}}</small></td><td>{{item.detail}}</td><td>{{date(item.updatedAt)}}</td></tr>
         }
         </tbody></table></div>
       }
     </section>
     @if(selected().size){
       <section class="confirm">
         <div><h2>Delete {{selected().size}} selected record(s)</h2><p>This action permanently deletes the selected database records and their listed dependent metadata. It cannot be undone. No files will be removed from disk.</p></div>
         <label><span>Type DELETE to confirm</span><input [value]="confirmation()" (input)="confirmation.set($any($event.target).value)" autocomplete="off" [disabled]="deleting()"></label>
         <button class="danger" (click)="execute()" [disabled]="deleting()||loading()||data.blockers.length>0||confirmation()!=='DELETE'">{{deleting()?'Deleting…':'Delete selected records'}}</button>
       </section>
     }
   }
 </div>`,
 styles:[`
 :host{display:block;color:#182d3e}.page{max-width:1440px;margin:auto;padding:28px 32px}.heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}.heading h1,h2{margin:0}.heading p{margin:7px 0;color:#64758b}.notice,.warning,.list,.confirm{background:white;border:1px solid #e2e9f0;border-radius:12px;padding:18px;margin-bottom:16px}.notice p,.warning p,.confirm p{font-size:13px;line-height:1.55;margin:6px 0;color:#526478}.notice{border-left:4px solid #0d8884}.warning{background:#fff8e7;border-color:#e5cb91;color:#77591d}.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:16px}.stat{border:1px solid #e2e9f0;border-radius:10px;background:white;padding:16px;text-align:left;color:#64758b;cursor:pointer;display:grid;gap:8px}.stat strong{font-size:26px;color:#182d3e}.stat.active{border-color:#0d8884;box-shadow:0 0 0 1px #0d8884}.secondary,.danger{border:1px solid #d6e0e9;border-radius:8px;padding:10px 13px;background:white;color:#245369;font-weight:600;cursor:pointer;font:inherit}.danger{background:#b83232;border-color:#b83232;color:white}.secondary:disabled,.danger:disabled{opacity:.5;cursor:not-allowed}.toolbar,.confirm{display:flex;align-items:end;gap:12px;flex-wrap:wrap}.toolbar>div,.confirm>div{flex:1;min-width:170px}.toolbar h2,.confirm h2{font-size:18px}.toolbar span,.confirm label span,.hint{color:#64758b;font-size:12px}label{display:grid;gap:4px}input:not([type=checkbox]),select{font:inherit;border:1px solid #d6e0e9;border-radius:8px;padding:9px;background:#fff;max-width:230px}input[type=checkbox]{width:18px;height:18px;accent-color:#0d8884}.table-scroll{overflow:auto;margin-top:18px}table{width:100%;border-collapse:collapse;font-size:13px;text-align:left}th,td{padding:12px 10px;border-bottom:1px solid #e2e9f0;vertical-align:top}th{background:#f5f8fa;color:#64758b;font-size:11px;white-space:nowrap}td{overflow-wrap:anywhere}td:nth-child(2){min-width:160px}td:nth-child(4){min-width:220px}td small{display:block;color:#64758b;margin-top:4px}tr.chosen{background:#f0faf7}.confirm{border-color:#e3b0b0}.empty,.hint{padding:12px 0}.error,.success{padding:12px;border-radius:8px;background:#fff0f0;color:#a33232}.success{background:#e8f6ee;color:#24683d}@media(max-width:900px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.page{padding:18px}.heading{align-items:start;flex-direction:column}}
 `],
})
export class CleanupPageComponent {
 private readonly http=inject(HttpClient);
 readonly context=inject(ChannelContextService);
 readonly categories=categories;
 readonly preview=signal<CleanupPreview|null>(null);
 readonly selected=signal<Set<string>>(new Set());
 readonly filter=signal<Category|'all'>('all');
 readonly search=signal('');
 readonly confirmation=signal('');
 readonly error=signal('');
 readonly message=signal('');
 readonly loading=signal(false);
 readonly deleting=signal(false);
 private generation=0;

 readonly visible=computed(()=>{
   const search=this.search().trim().toLowerCase(),filter=this.filter();
   return (this.preview()?.items??[]).filter(item=>(filter==='all'||filter===item.category)&&(!search||[item.title,item.detail,item.status,this.label(item.category)].join(' ').toLowerCase().includes(search)));
 });
 readonly hasMore=computed(()=>{const preview=this.preview();return !!preview&&categories.some(c=>preview.counts[c.id]>preview.previewLimitPerCategory)});

 constructor(){
   effect(()=>{this.context.channelVersion();const id=this.context.selectedChannelId();this.generation++;this.preview.set(null);this.clearSelection();this.message.set('');this.error.set('');this.filter.set('all');this.search.set('');if(id)void this.load(id);});
 }
 private url(id:string){return `http://localhost:3000/api/v1/channels/${id}/cleanup`}
 label(category:Category){return categories.find(c=>c.id===category)?.label??category}
 date(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString():'—'}
 isSelected(item:CleanupItem){return this.selected().has(key(item))}
 toggle(item:CleanupItem,checked:boolean){
   if(this.deleting())return;
   const next=new Set(this.selected());
   if(checked&&next.size<(this.preview()?.limit??100))next.add(key(item));else if(!checked)next.delete(key(item));
   this.selected.set(next);this.confirmation.set('');
 }
 clearSelection(){this.selected.set(new Set());this.confirmation.set('')}
 selectVisible(){
   if(this.deleting())return;
   const next=new Set(this.selected()),limit=this.preview()?.limit??100;
   for(const item of this.visible()){if(next.size>=limit)break;next.add(key(item))}
   this.selected.set(next);this.confirmation.set('');
 }
 refresh(){const id=this.context.selectedChannelId();if(id&&!this.deleting())void this.load(id)}
 private async load(id:string){
   const version=++this.generation;
   this.loading.set(true);this.error.set('');this.clearSelection();
   try{const preview=await firstValueFrom(this.http.get<CleanupPreview>(this.url(id),{withCredentials:true}));if(version===this.generation&&this.context.selectedChannelId()===id)this.preview.set(preview)}
   catch(e:any){if(version===this.generation&&this.context.selectedChannelId()===id){this.preview.set(null);this.error.set(e.error?.message??'Could not load cleanup preview.')}}
   finally{if(version===this.generation)this.loading.set(false)}
 }
 async execute(){
   const data=this.preview(),id=this.context.selectedChannelId();
   if(!id||data?.channel.id!==id||this.deleting()||this.loading()||data.blockers.length||this.confirmation()!=='DELETE')return;
   const selections=data.items.filter(item=>this.selected().has(key(item))).map(({category,id,stamp})=>({category,id,stamp}));
   if(!selections.length||selections.length>data.limit)return;
   this.deleting.set(true);this.error.set('');this.message.set('');
   try{
     const result=await firstValueFrom(this.http.post<{total:number;deleted:Partial<Record<Category,number>>}>(this.url(id),{confirmation:'DELETE',selections},{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}));
     if(this.context.selectedChannelId()===id){this.message.set(`Deleted ${result.total} selected record(s). Refresh other open pages to see the changes.`);await this.load(id)}
   }catch(e:any){if(this.context.selectedChannelId()===id){await this.load(id);this.error.set(e.error?.message??'Cleanup could not be completed. Review the new preview.')}}
   finally{this.deleting.set(false)}
 }
}
