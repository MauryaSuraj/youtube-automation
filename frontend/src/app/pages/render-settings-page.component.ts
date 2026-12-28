import {Component,DestroyRef,effect,inject,signal,untracked} from '@angular/core';
import {FormBuilder,ReactiveFormsModule} from '@angular/forms';
import {HttpClient,HttpHeaders} from '@angular/common/http';
import {RouterLink} from '@angular/router';
import {finalize,Subscription} from 'rxjs';
import {ChannelContextService} from '../channel-context.service';

const moods=['calm','mystery','suspense','fear','chase','sadness','hope'] as const;
type Mood=typeof moods[number];
const labels:Record<Mood,string>={calm:'Calm / documentary',mystery:'Mystery / discovery',suspense:'Suspense / tension',fear:'Fear / horror',chase:'Chase / urgency',sadness:'Sadness / loss',hope:'Hope / relief'};
interface Config {music:string|null;musicMode:'fixed'|'adaptive';moodTracks:Partial<Record<Mood,string>>;musicVolume:number;duckFixed?:boolean;cue:string|null;cueVolume:number;licensed:boolean;captions:boolean;transition:string;animateStills:boolean}
@Component({standalone:true,imports:[ReactiveFormsModule,RouterLink],template:`
<div class="page"><h1>Music & editing preferences</h1><a [routerLink]="['/channels',context.selectedChannelId(),'production']">Back to Render Studio</a>
@if(!context.selectedChannelId()){<p>Select a channel.</p>}@else{
<section><h2>Background music</h2><p>Preferences apply to this channel. They are frozen when a new preview is queued and reused for the final render.</p>
@if(error()){<p role="alert" class="error">{{error()}}</p>}
<form [formGroup]="form" (ngSubmit)="save()">
<label>Music mode<select formControlName="musicMode"><option value="fixed">Fixed track / no music</option><option value="adaptive">Automatic — match the scene mood</option></select></label>
@if(form.controls.musicMode.value==='adaptive'){
<div class="notice"><strong>Scene-aware scoring</strong><p>Uses the storyboard's music direction and emotional context. Consecutive shots with the same mood share a continuous bed. Music fades between moods and gets quieter during speech. A shot can explicitly request musical silence while leaving dialogue and sound effects intact.</p></div>
<h3>Mood library</h3><p>Use the included local ambient synth, or select your own authorized track for each mood. No additional AI model or paid API is required.</p>
<div class="moods" formGroupName="moodTracks">@for(mood of moods;track mood){
<label>{{moodLabel(mood)}}<select [formControlName]="mood"><option value="">Local ambient score</option>@for(track of tracks();track track){<option [value]="track">{{track}}</option>}</select></label>
}</div>
<div class="preview"><h3>Listen to a mood</h3><p>Save your preferences first to hear the saved track mapping. This is an eight-second solo sample, before dialogue ducking or mix volume.</p>
<label>Preview mood<select #previewMood>@for(mood of moods;track mood){<option [value]="mood">{{moodLabel(mood)}}</option>}</select></label>
<button type="button" class="secondary" [disabled]="previewBusy()||!loaded()||busy()" (click)="preview(previewMood.value)">{{previewBusy()?'Preparing…':'Generate music sample'}}</button>
@if(previewUrl()){<audio controls [src]="previewUrl()" aria-label="Saved mood sample"></audio>}
</div>
}@else{
<label>Background music<select formControlName="music"><option value="">None</option>@for(track of tracks();track track){<option [value]="track">{{track}}</option>}</select></label>
}
@if(form.controls.musicMode.value==='fixed'){<label><input type="checkbox" formControlName="duckFixed"> Lower music automatically while narration plays</label>}
<label>Music volume (0–30%)<input type="range" min="0" max=".3" step=".01" formControlName="musicVolume"><span>{{percentage(form.controls.musicVolume.value)}}% of source level</span></label>
<h3>Sound effects & editing</h3>
<div class="preview"><p>Listen to the original local effect library before selecting cues in the storyboard. Auto resolves only recognized descriptions; unsupported cues are reported in Render Studio.</p>
<label>Sound effect<select #sound>@for(item of soundEffects();track item){<option [value]="item">{{item.replaceAll('-',' ')}}</option>}</select></label>
<button type="button" class="secondary" [disabled]="!soundEffects().length||previewBusy()" (click)="previewSound(sound.value)">Preview effect</button>
@if(soundUrl()){<audio controls [src]="soundUrl()" aria-label="Scene sound effect"></audio>}</div>
<label>Scene-cut sound cue (optional)<select formControlName="cue"><option value="">None</option>@for(track of tracks();track track){<option [value]="track">{{track}}</option>}</select></label>
<label>Sound cue volume<input type="number" min="0" max=".35" step=".01" formControlName="cueVolume"></label>
@if(usesTracks()){<label class="check"><input type="checkbox" formControlName="licensed"> I have the rights to use these tracks on this channel.</label>}
<label>Scene transition (narrated)<select formControlName="transition"><option value="cut">Clean cut (recommended for cinematic shots)</option><option value="fade">Short fade-in on each shot</option></select></label>
<label class="check"><input type="checkbox" formControlName="captions"> Burn in phrase captions on narrated videos</label>
<label class="check"><input type="checkbox" formControlName="animateStills"> Gentle camera movement on narrated still images</label>
<p>Put authorized WAV, MP3, OGG or M4A files in the local <code>editing-audio</code> directory, then reload this page. Automatic music works without any files; fixed mode with no track remains silent (except existing narration/effects).</p>
<button [disabled]="busy()||!loaded()">Save editing preferences</button>
@if(saved()){<p role="status">Saved for future previews.</p>}
</form></section>
}</div>`,styles:[`.page{padding:28px 32px;max-width:900px}section{background:white;border:1px solid #e7ebf2;border-radius:10px;padding:20px;margin-top:16px}label{display:grid;gap:6px;margin:12px 0;color:#536076}.check{display:flex;align-items:center;gap:8px}input,select,button{padding:10px;border:1px solid #e0e4ec;border-radius:7px}button{background:#6558dc;color:white}button:disabled{opacity:.5}.error{color:#b42318}a{color:#6558dc}.notice,.preview{background:#f5f7fb;padding:14px;border-radius:8px;margin:10px 0}.notice p,.preview p{margin:8px 0}.moods{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:0 14px}.preview audio{display:block;width:100%;margin-top:12px}.secondary{background:white;color:#5746bc}input[type=range]{width:100%;padding:0}h3{margin-top:22px}`]})
export class RenderSettingsPageComponent{
 readonly context=inject(ChannelContextService);private readonly http=inject(HttpClient);private readonly fb=inject(FormBuilder);private readonly destroy=inject(DestroyRef);
 readonly moods=moods;readonly moodLabel=(mood:Mood)=>labels[mood];readonly percentage=(n:number)=>Math.round(n*100);
 readonly soundEffects=signal<string[]>([]);readonly soundUrl=signal('');readonly tracks=signal<string[]>([]);readonly busy=signal(false);readonly loaded=signal(false);readonly saved=signal(false);readonly error=signal('');
 readonly previewUrl=signal('');readonly previewBusy=signal(false);private previewSub?:Subscription;
 readonly form=this.fb.nonNullable.group({music:[''],musicMode:this.fb.nonNullable.control<'fixed'|'adaptive'>('fixed'),moodTracks:this.fb.nonNullable.group({calm:[''],mystery:[''],suspense:[''],fear:[''],chase:[''],sadness:[''],hope:['']}),duckFixed:[true],musicVolume:[.12],cue:[''],cueVolume:[.12],licensed:[false],captions:[true],transition:['cut'],animateStills:[true]});
 constructor(){
  const changes=this.form.valueChanges.subscribe(()=>{this.saved.set(false);this.clearPreview();});
  this.destroy.onDestroy(()=>{changes.unsubscribe();this.clearPreview();});
  effect(cleanup=>{
   this.context.channelVersion();const id=this.context.selectedChannelId();
   untracked(()=>this.clearPreview());this.loaded.set(false);this.saved.set(false);this.error.set('');this.tracks.set([]);this.soundEffects.set([]);
   if(!id)return;
   const sub=this.http.get<{config:Config;tracks:string[];soundEffects?:string[]}>(this.url(id),{withCredentials:true}).subscribe({next:r=>{
    if(this.context.selectedChannelId()!==id)return;
    this.tracks.set(r.tracks);this.soundEffects.set(r.soundEffects??[]);this.form.reset({...r.config,music:r.config.music??'',cue:r.config.cue??'',musicMode:r.config.musicMode??'fixed',duckFixed:r.config.duckFixed??false,moodTracks:Object.fromEntries(moods.map(m=>[m,r.config.moodTracks?.[m]??'']))},{emitEvent:false});this.loaded.set(true);
   },error:e=>this.error.set(e.error?.message??'Could not load editing preferences')});cleanup(()=>sub.unsubscribe());
  });
 }
 private url(id:string){return 'http://localhost:3000/api/v1/channels/'+id+'/render-settings';}
 usesTracks(){const v=this.form.getRawValue();return !!v.cue||(v.musicMode==='adaptive'?Object.values(v.moodTracks).some(Boolean):!!v.music);}
 private clearPreview(){this.previewSub?.unsubscribe();this.previewSub=undefined;const url=this.previewUrl();if(url)URL.revokeObjectURL(url);this.previewUrl.set('');if(this.soundUrl())URL.revokeObjectURL(this.soundUrl());this.soundUrl.set('');this.previewBusy.set(false);}
 preview(mood:string){
  const id=this.context.selectedChannelId();if(!id||!moods.includes(mood as Mood))return;
  this.clearPreview();this.error.set('');this.previewBusy.set(true);
  this.previewSub=this.http.get(this.url(id)+'/music-preview/'+mood,{withCredentials:true,responseType:'blob'}).pipe(finalize(()=>this.previewBusy.set(false))).subscribe({
   next:blob=>{if(this.context.selectedChannelId()===id)this.previewUrl.set(URL.createObjectURL(blob));},
   error:()=>this.error.set('Could not prepare the saved music sample. Check the selected track and try again.')
  });
 }
 previewSound(effect:string){const id=this.context.selectedChannelId();if(!id||!this.soundEffects().includes(effect))return;this.clearPreview();this.previewBusy.set(true);this.previewSub=this.http.get(this.url(id)+'/sound-preview/'+effect,{withCredentials:true,responseType:'blob'}).pipe(finalize(()=>this.previewBusy.set(false))).subscribe({next:b=>{if(this.context.selectedChannelId()===id)this.soundUrl.set(URL.createObjectURL(b));},error:()=>this.error.set('Could not preview effect')});}
 save(){
  const id=this.context.selectedChannelId();if(!id)return;const value=this.form.getRawValue();
  if(this.usesTracks()&&!value.licensed){this.error.set('Confirm rights to the selected tracks');return;}
  const moodTracks=value.musicMode==='adaptive'?Object.fromEntries(Object.entries(value.moodTracks).filter(([,name])=>name)):{};
  const body={...value,music:value.musicMode==='fixed'?value.music||null:null,moodTracks,cue:value.cue||null};
  this.clearPreview();this.error.set('');this.saved.set(false);this.busy.set(true);
  this.http.post(this.url(id),body,{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).pipe(finalize(()=>this.busy.set(false))).subscribe({next:()=>{if(this.context.selectedChannelId()===id)this.saved.set(true)},error:e=>this.error.set(e.error?.message??'Could not save editing preferences')});
 }
}
