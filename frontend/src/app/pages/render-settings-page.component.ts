import {Component,effect,inject,signal} from '@angular/core';
import {FormBuilder,ReactiveFormsModule} from '@angular/forms';
import {HttpClient,HttpHeaders} from '@angular/common/http';
import {RouterLink} from '@angular/router';
import {finalize} from 'rxjs';
import {ChannelContextService} from '../channel-context.service';
interface Config {music:string|null;musicVolume:number;cue:string|null;cueVolume:number;licensed:boolean;captions:boolean;transition:string;animateStills:boolean}
@Component({standalone:true,imports:[ReactiveFormsModule,RouterLink],template:`
<div class="page"><h1>Editing preferences</h1><a [routerLink]="['/channels',context.selectedChannelId(),'production']">Back to Render Studio</a>
@if(!context.selectedChannelId()){<p>Select a channel.</p>}@else{
<section><h2>Channel render settings</h2><p>These settings are frozen at preview creation and reused for the final render. Changes only affect new previews.</p>
@if(error()){<p role="alert" class="error">{{error()}}</p>}
<form [formGroup]="form" (ngSubmit)="save()">
<label>Background music<select formControlName="music"><option value="">None</option>@for(track of tracks();track track){<option [value]="track">{{track}}</option>}</select></label>
<label>Music volume<input type="number" min="0" max=".3" step=".01" formControlName="musicVolume"></label>
<label>Scene-cut sound cue<select formControlName="cue"><option value="">None</option>@for(track of tracks();track track){<option [value]="track">{{track}}</option>}</select></label>
<label>Sound cue volume<input type="number" min="0" max=".35" step=".01" formControlName="cueVolume"></label>
@if(form.controls.music.value||form.controls.cue.value){<label class="check"><input type="checkbox" formControlName="licensed"> I have the rights to use these tracks on this channel.</label>}
<label>Scene transition (narrated)<select formControlName="transition"><option value="cut">Clean cut (recommended for cinematic shots)</option><option value="fade">Short fade-in on each shot</option></select></label>
<label class="check"><input type="checkbox" formControlName="captions"> Burn in phrase captions on narrated videos</label>
<label class="check"><input type="checkbox" formControlName="animateStills"> Gentle camera movement on narrated still images</label>
<p>Put authorized WAV, MP3, OGG or M4A tracks in the local editing-audio directory, then reload this page. Visual stories remain silent unless sound is selected.</p>
<button [disabled]="busy()||!loaded()">Save editing preferences</button>
@if(saved()){<p>Saved for future previews.</p>}
</form></section>
}</div>`,styles:[`.page{padding:28px 32px;max-width:900px}section{background:white;border:1px solid #e7ebf2;border-radius:10px;padding:20px;margin-top:16px}label{display:grid;gap:6px;margin:12px 0;color:#536076}.check{display:flex;align-items:center;gap:8px}input,select,button{padding:10px;border:1px solid #e0e4ec;border-radius:7px}button{background:#6558dc;color:white}button:disabled{opacity:.5}.error{color:#b42318}a{color:#6558dc}`]})
export class RenderSettingsPageComponent{
 readonly context=inject(ChannelContextService);private readonly http=inject(HttpClient);private readonly fb=inject(FormBuilder);
 readonly tracks=signal<string[]>([]);readonly busy=signal(false);readonly loaded=signal(false);readonly saved=signal(false);readonly error=signal('');
 readonly form=this.fb.nonNullable.group({music:[''],musicVolume:[.12],cue:[''],cueVolume:[.12],licensed:[false],captions:[true],transition:['cut'],animateStills:[true]});
 constructor(){effect(cleanup=>{this.context.channelVersion();const id=this.context.selectedChannelId();this.loaded.set(false);this.saved.set(false);this.error.set('');this.tracks.set([]);if(!id)return;const sub=this.http.get<{config:Config;tracks:string[]}>(this.url(id),{withCredentials:true}).subscribe({next:r=>{if(this.context.selectedChannelId()!==id)return;this.tracks.set(r.tracks);this.form.reset({...r.config,music:r.config.music??'',cue:r.config.cue??''});this.loaded.set(true);},error:e=>this.error.set(e.error?.message??'Could not load editing preferences')});cleanup(()=>sub.unsubscribe());});}
 private url(id:string){return 'http://localhost:3000/api/v1/channels/'+id+'/render-settings';}
 save(){const id=this.context.selectedChannelId();if(!id)return;const value=this.form.getRawValue();if((value.music||value.cue)&&!value.licensed){this.error.set('Confirm rights to the selected tracks');return;}this.error.set('');this.saved.set(false);this.busy.set(true);this.http.post(this.url(id),{...value,music:value.music||null,cue:value.cue||null},{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).pipe(finalize(()=>this.busy.set(false))).subscribe({next:()=>{if(this.context.selectedChannelId()===id)this.saved.set(true)},error:e=>this.error.set(e.error?.message??'Could not save editing preferences')});}
}
