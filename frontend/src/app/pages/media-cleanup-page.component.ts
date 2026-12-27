import { Component, computed, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
import { RouterLink } from '@angular/router';

const categories=[{id:'scene-media',label:'Scene media'},{id:'character-images',label:'Character images'},{id:'render-outputs',label:'Rendered videos'}] as const;
type Category=typeof categories[number]['id'];
interface Item {category:Category;id:string;title:string;status:string;detail:string;stamp:string;byteSize:number;files:Array<{relativePath:string;byteSize:number;fingerprint:string}>}
interface Preview {channel:{id:string;name:string};counts:Record<Category,number>;eligibleBytes:number;items:Item[];blockers:string[];pending:Array<{id:string;relativePath:string;byteSize:number;errorMessage:string|null}>;pendingCount:number;limit:number;previewLimitPerCategory:number}
interface Result {recordsDeleted?:number;filesRemoved:number;filesAlreadyMissing:number;bytesFreed:number;pendingCount:number;warning?:string}
const key=(item:Item)=>item.category+':'+item.id;
@Component({
 standalone:true,imports:[RouterLink],
 template:`
 <main class="page">
   <header class="heading"><div><h1>Media & Storage Cleanup</h1><p>{{context.selectedChannel()?.name}} · Delete unused media and reclaim storage.</p></div><a [routerLink]="['/channels',context.selectedChannelId(),'cleanup']">Database cleanup</a><button class="secondary" (click)="refresh()" [disabled]="busy()||loading()">Refresh preview</button></header>
   <aside class="notice"><strong>Only unreferenced media is eligible.</strong><p>Approved assets, referenced images, published videos and managed workflow outputs are protected. Stop generation and close other editing tabs before deleting. Files are permanently removed after the database update; there is no undo.</p></aside>
   @if(error()){<p class="error" role="alert">{{error()}}</p>}
   @if(message()){<p class="success" role="status">{{message()}}</p>}
   @if(loading()){<p role="status">Checking file usage and sizes…</p>}
   @if(preview();as data){
     <div class="stats"><article><span>Eligible file size</span><strong>{{size(data.eligibleBytes)}}</strong></article>
       @for(category of categories;track category.id){<button type="button" class="stat" [class.active]="filter()===category.id" (click)="filter.set(filter()===category.id?'all':category.id)"><span>{{category.label}}</span><strong>{{data.counts[category.id]||0}}</strong></button>}
     </div>
     @if(data.blockers.length){<section class="warning" role="alert"><strong>Deletion temporarily blocked</strong>@for(blocker of data.blockers;track blocker){<p>{{blocker}}</p>}<p>Wait for active work to finish and refresh.</p></section>}
     @if(data.pendingCount){
       <section class="pending"><div class="heading"><div><h2>Pending file removal ({{data.pendingCount}})</h2><p>These files belong to records already deleted. Retry removal when storage and providers are available.</p></div><button class="secondary" [disabled]="busy()||loading()||data.blockers.length>0" (click)="retry()">Retry pending files</button></div>
       @for(file of data.pending;track file.id){<p class="file"><code>{{file.relativePath}}</code> · {{size(file.byteSize)}} @if(file.errorMessage){<small>{{file.errorMessage}}</small>}</p>}
       @if(data.pendingCount>data.pending.length){<small>Showing the first {{data.pending.length}} pending files. Refresh to load more.</small>}
       </section>
     }
     <section class="list">
       <div class="toolbar"><div><h2>Files eligible for cleanup</h2><small>{{visible().length}} shown · {{selected().size}} selected</small></div>
         <label>Search<input [value]="search()" (input)="search.set($any($event.target).value)" placeholder="Title, status or filename"></label>
         <label>Category<select [value]="filter()" (change)="filter.set($any($event.target).value)"><option value="all">All categories</option>@for(c of categories;track c.id){<option [value]="c.id">{{c.label}}</option>}</select></label>
         <button class="secondary" (click)="selectVisible()" [disabled]="busy()||!visible().length||selected().size>=data.limit">Select shown (max {{data.limit}})</button><button class="secondary" (click)="clear()" [disabled]="busy()||!selected().size">Clear</button>
       </div>
       @if(hasMore()){<p class="hint">Showing up to {{data.previewLimitPerCategory}} records per category. Refresh after deleting to see more.</p>}
       @if(!visible().length){<p class="hint">No eligible file-bearing media in this view. References, approval, production history, managed path checks or file permissions may protect other records.</p>}
       @else{<div class="table-scroll"><table><thead><tr><th>Select</th><th>Record</th><th>Type / status</th><th>Files</th><th>File size</th></tr></thead><tbody>
         @for(item of visible();track item.category+':'+item.id){
           <tr [class.chosen]="isSelected(item)"><td><input type="checkbox" [checked]="isSelected(item)" [disabled]="busy()||(!isSelected(item)&&selected().size>=data.limit)" [attr.aria-label]="'Select '+item.title" (change)="toggle(item,$any($event.target).checked)"></td>
           <td><strong>{{item.title}}</strong><small>{{item.detail}}</small></td><td>{{label(item.category)}}<small>{{item.status}}</small></td>
           <td><details><summary>{{item.files.length}} file(s)</summary>@for(file of item.files;track file.relativePath){<p class="file"><code>{{file.relativePath}}</code>@if(file.fingerprint==='missing'){<small>Already missing</small>}</p>}</details></td><td>{{size(item.byteSize)}}</td></tr>
         }
       </tbody></table></div>}
     </section>
     @if(selected().size){<section class="confirm"><div><h2>Delete {{selected().size}} selected record(s)</h2><p>Estimated file size: <strong>{{size(selectedBytes())}}</strong>. Files and listed records will be permanently removed.</p></div><label>Type DELETE FILES to confirm<input [value]="confirmation()" (input)="confirmation.set($any($event.target).value)" autocomplete="off" [disabled]="busy()"></label><button class="danger" [disabled]="busy()||loading()||data.blockers.length>0||confirmation()!=='DELETE FILES'" (click)="execute()">Delete selected media</button></section>}
   }
 </main>`,
 styles:[`
 :host{display:block;color:#182d3e}.page{max-width:1440px;margin:auto;padding:28px 32px}.heading,.toolbar,.confirm{display:flex;align-items:center;flex-wrap:wrap;gap:14px}.heading>div,.toolbar>div,.confirm>div{flex:1;min-width:180px}.heading h1,h2{margin:0}.heading p,.notice p,.warning p,.confirm p{margin:8px 0;font-size:13px;line-height:1.5;color:#64758b}.notice,.warning,.pending,.list,.confirm{margin:14px 0;background:white;border:1px solid #e2e9f0;border-radius:12px;padding:18px}.notice{border-left:4px solid #0d8884}.warning{background:#fff8e7;border-color:#e5cb91}.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.stats article,.stat{background:white;border:1px solid #e2e9f0;border-radius:10px;display:grid;gap:8px;padding:16px;text-align:left;font:inherit;color:#64758b}.stats strong{font-size:25px;color:#182d3e}.stat{cursor:pointer}.stat.active{border-color:#0d8884;box-shadow:0 0 0 1px #0d8884}.secondary,.danger{font:inherit;cursor:pointer;border:1px solid #d6e0e9;border-radius:8px;color:#245369;background:white;padding:10px 13px}.danger{background:#b83232;color:#fff;border-color:#b83232}.secondary:disabled,.danger:disabled{opacity:.5;cursor:not-allowed}.toolbar,.confirm{align-items:end}.toolbar h2,.confirm h2,.pending h2{font-size:18px}label{display:grid;gap:5px;font-size:12px;color:#64758b}input:not([type=checkbox]),select{font:inherit;padding:9px;border:1px solid #d6e0e9;border-radius:8px;background:white;max-width:230px}input[type=checkbox]{width:18px;height:18px;accent-color:#0d8884}.table-scroll{overflow:auto;margin-top:16px}table{border-collapse:collapse;width:100%;text-align:left;font-size:13px}th,td{border-bottom:1px solid #e2e9f0;padding:11px 9px;vertical-align:top;overflow-wrap:anywhere}th{background:#f6f8fa;white-space:nowrap;color:#64758b;font-size:11px}td:nth-child(2){min-width:210px}td small,small{color:#64758b}td small,.file small{display:block;margin-top:4px}.file{font-size:12px;overflow-wrap:anywhere}.chosen{background:#f0faf7}.confirm{border-color:#e3b0b0}.error,.success{padding:12px;border-radius:8px;color:#a33232;background:#fff0f0}.success{color:#24683d;background:#e8f6ee}.hint{color:#64758b;font-size:13px}a{color:#087978}@media(max-width:900px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.page{padding:18px}}
 `],
})
export class MediaCleanupPageComponent {
 private readonly http=inject(HttpClient);readonly context=inject(ChannelContextService);readonly categories=categories;
 readonly preview=signal<Preview|null>(null);readonly loading=signal(false);readonly busy=signal(false);readonly message=signal('');readonly error=signal('');
 readonly selected=signal<Set<string>>(new Set());readonly filter=signal<Category|'all'>('all');readonly search=signal('');readonly confirmation=signal('');
 private generation=0;
 readonly visible=computed(()=>{const q=this.search().trim().toLowerCase(),f=this.filter();return (this.preview()?.items??[]).filter(i=>(f==='all'||f===i.category)&&(!q||[i.title,i.status,...i.files.map(x=>x.relativePath)].join(' ').toLowerCase().includes(q)))});
 readonly selectedBytes=computed(()=>(this.preview()?.items??[]).filter(i=>this.selected().has(key(i))).reduce((n,i)=>n+i.byteSize,0));
 readonly hasMore=computed(()=>{const data=this.preview();return !!data&&categories.some(c=>data.counts[c.id]>data.previewLimitPerCategory)});
 constructor(){effect(()=>{this.context.channelVersion();const id=this.context.selectedChannelId();this.generation++;this.preview.set(null);this.clear();this.message.set('');this.error.set('');this.filter.set('all');this.search.set('');if(id)void this.load(id)})}
 label(category:Category){return categories.find(c=>c.id===category)?.label??category}
 size(bytes:number){if(!bytes)return '0 B';const index=Math.min(4,Math.floor(Math.log(bytes)/Math.log(1024)));return (bytes/1024**index).toLocaleString(undefined,{maximumFractionDigits:2})+' '+['B','KiB','MiB','GiB','TiB'][index]}
 isSelected(i:Item){return this.selected().has(key(i))}
 toggle(i:Item,checked:boolean){if(this.busy())return;const next=new Set(this.selected());if(checked&&next.size<(this.preview()?.limit??50))next.add(key(i));else if(!checked)next.delete(key(i));this.selected.set(next);this.confirmation.set('')}
 clear(){this.selected.set(new Set());this.confirmation.set('')}
 selectVisible(){if(this.busy())return;const next=new Set(this.selected());for(const item of this.visible()){if(next.size>=(this.preview()?.limit??50))break;next.add(key(item))}this.selected.set(next);this.confirmation.set('')}
 private url(id:string){return `http://localhost:3000/api/v1/channels/${id}/media-cleanup`}
 private headers(){return new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}
 refresh(){const id=this.context.selectedChannelId();if(id&&!this.busy())void this.load(id)}
 private async load(id:string){
   const version=++this.generation;this.loading.set(true);this.error.set('');this.clear();
   try{const data=await firstValueFrom(this.http.get<Preview>(this.url(id),{withCredentials:true}));if(version===this.generation&&this.context.selectedChannelId()===id)this.preview.set(data)}
   catch(e:any){if(version===this.generation&&this.context.selectedChannelId()===id){this.preview.set(null);this.error.set(e.error?.message??'Could not check media storage.')}}
   finally{if(version===this.generation)this.loading.set(false)}
 }
 async execute(){
   const data=this.preview(),id=this.context.selectedChannelId();if(!data||data.channel.id!==id||this.busy()||this.loading()||data.blockers.length||this.confirmation()!=='DELETE FILES')return;
   const selections=data.items.filter(i=>this.selected().has(key(i))).map(({category,id,stamp})=>({category,id,stamp}));
   if(!selections.length||selections.length>data.limit)return;
   await this.action(id,this.url(id),{confirmation:'DELETE FILES',selections});
 }
 async retry(){const data=this.preview(),id=this.context.selectedChannelId();if(!data||data.channel.id!==id||this.busy()||this.loading()||data.blockers.length||!data.pendingCount)return;await this.action(id,this.url(id)+'/retry',{})}
 private async action(id:string,url:string,body:unknown){
   this.busy.set(true);this.error.set('');this.message.set('');
   try{
     const result=await firstValueFrom(this.http.post<Result>(url,body,{withCredentials:true,headers:this.headers()}));
     if(this.context.selectedChannelId()===id){this.message.set((result.recordsDeleted!==undefined?result.recordsDeleted+' records deleted. ':'')+result.filesRemoved+' files removed, '+this.size(result.bytesFreed)+' file bytes freed. '+result.filesAlreadyMissing+' already missing. '+result.pendingCount+' pending. '+(result.warning??''));await this.load(id)}
   }catch(e:any){if(this.context.selectedChannelId()===id){await this.load(id);this.error.set(e.error?.message??'Could not finish media cleanup. Review the new preview and pending files.')}}
   finally{this.busy.set(false)}
 }
}
