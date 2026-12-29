import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
type Provider='indic-parler'|'piper'|'espeak-ng';
export interface StudioVoice {provider:Provider;narrator:string;emotion:string;pace:string;pronunciations?:{original:string;spoken:string}[]}
export interface StudioPreferences {visualMode:'cinematic'|'layered-2d';voice:StudioVoice}
export const defaultStudio=():StudioPreferences=>({visualMode:'layered-2d',voice:{provider:'indic-parler',narrator:'parler-rohit',emotion:'suspense',pace:'normal',pronunciations:[]}});
const choices:Record<Provider,{id:string;label:string}[]>={
 'indic-parler':[{id:'parler-rohit',label:'Rohit'},{id:'parler-divya',label:'Divya'},{id:'parler-aman',label:'Aman'},{id:'parler-rani',label:'Rani'}],
 piper:[{id:'default',label:'Configured default'},{id:'hi_IN-rohan-medium',label:'Rohan'},{id:'hi_IN-pratham-medium',label:'Pratham'},{id:'hi_IN-priyamvada-medium',label:'Priyamvada'}],
 'espeak-ng':[{id:'default',label:'System preview'}]
};
@Component({standalone:true,imports:[FormsModule,RouterLink],template:`
<section class="voice-studio">
  <header><div><h1>Animation & Voice Studio</h1><p>Set defaults for new guided episodes in {{context.selectedChannel()?.name}}.</p></div><button (click)="load()" [disabled]="busy()">Refresh</button></header>
  @if(error()){<p role="alert" class="error">{{error()}}</p>} @if(message()){<p role="status" class="notice">{{message()}}</p>}
  <div class="grid">
    <article><h2>Production style</h2>
      <label><input type="radio" name="mode" value="layered-2d" [(ngModel)]="form.visualMode"> 2D illustrated cutout</label><p>Approved character cutouts and painted backgrounds; local CPU renders, controlled camera movements, no AI-generated frame deformation.</p>
      <label><input type="radio" name="mode" value="cinematic" [(ngModel)]="form.visualMode"> Cinematic / AI motion</label><p>Keep the existing ComfyUI still-image and optional LTX video workflow.</p>
      <h2>Installed voices</h2>
      @for(p of providers();track p.provider){<div class="provider"><strong>{{p.provider}}</strong><span [class.good]="p.status==='healthy'">{{p.status==='healthy'?'Ready':'Not ready'}}</span><small>{{p.detail}}</small></div>}
      <p>For expressive local Hindi, start the optional <code>expressive-voice</code> Docker profile. Model loading and CPU synthesis may take several minutes. A loaded model is not a speed benchmark.</p>
    </article>
    <article><h2>Narrator & dialogue delivery</h2>
      <label>Voice engine<select [(ngModel)]="form.voice.provider" (ngModelChange)="changeProvider()"><option value="indic-parler">Indic Parler · expressive Hindi</option><option value="piper">Piper · local neural</option><option value="espeak-ng">eSpeak · preview only</option></select></label>
      <label>Narrator<select [(ngModel)]="form.voice.narrator">@for(v of voices();track v.id){<option [value]="v.id">{{v.label}}</option>}</select></label>
      @if(form.voice.provider==='indic-parler'){
       <div class="two"><label>Emotion<select [(ngModel)]="form.voice.emotion">@for(e of emotions;track e){<option [value]="e">{{e}}</option>}</select></label>
       <label>Delivery speed<select [(ngModel)]="form.voice.pace"><option value="slow">Slow</option><option value="normal">Natural</option><option value="fast">Fast</option></select></label></div>
       <small>Emotion is a model instruction, not guaranteed acting or timing. Audition and approve every recording.</small>
      }@else{<small>This provider does not support expressive delivery controls.</small>}
      <label>Pronunciation overrides (optional)<textarea rows="3" [(ngModel)]="pronunciations" placeholder="AI = ए आई&#10;Platform = प्लेटफॉर्म"></textarea></label><small>One exact phrase = spoken replacement per line. The approved written script and subtitles remain unchanged.</small>
      <label>Test script<textarea rows="4" maxlength="400" [(ngModel)]="sample"></textarea></label>
      @if(form.voice.provider==='indic-parler'){<small>For the first preview, use one short Hindi sentence and pause other AI workloads. Longer samples can take much longer on CPU.</small>
      <button type="button" (click)="sample=shortSample" [disabled]="busy()">Use short test sentence</button>}
      <button (click)="preview()" [disabled]="busy()||!sample.trim()">Generate voice preview</button>
      @if(previewStatus()){<p class="notice" role="status">{{previewStatus()}}</p>}
      @if(previewError()){<p class="error" role="alert">{{previewError()}}</p>}
      @if(audio();as source){
        <audio controls [src]="source" preload="metadata" aria-label="Generated voice preview" (error)="playbackFailed()"></audio>
        <a [href]="source" download="voice-preview.wav">Download voice preview (WAV)</a>
      }
    </article>
  </div>
  <div class="actions"><button class="primary" (click)="save()" [disabled]="busy()">Save channel defaults</button><a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']">Open video projects</a></div>
  <p>Existing approved episodes stay unchanged. Character voices and per-shot delivery can be edited in the guided episode storyboard before handoff.</p>
</section>`,styles:[`
:host{display:block}.voice-studio{padding:24px;max-width:1100px;margin:auto;color:#243b50}header,.actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}h1{font-size:28px;margin:0}h2{font-size:18px;margin:4px 0 12px}p,small{color:#627789;line-height:1.5}p{margin:8px 0 14px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}article{border:1px solid #dfe8ef;border-radius:14px;padding:20px;background:white;display:grid;gap:10px;align-content:start}label{display:grid;gap:5px;font-weight:600;font-size:14px}label:has(input[type=radio]){display:flex;align-items:center;gap:8px}select,textarea{width:100%;box-sizing:border-box;border:1px solid #c5d4e0;padding:10px;border-radius:8px;font:inherit;color:#243b50}textarea{resize:vertical}.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.provider{display:flex;justify-content:space-between;gap:5px;flex-wrap:wrap;border-bottom:1px solid #e1e9f0;padding:8px 0}.provider small{width:100%}.provider span{color:#a05211}.provider span.good{color:#167846}.actions{margin-top:18px;justify-content:start}button{cursor:pointer;background:white;border:1px solid #c9d8df;color:#146e72;border-radius:8px;padding:10px 15px;font:inherit;font-weight:600}button.primary{background:#0d807b;color:white;border-color:#0d807b}button:disabled{opacity:.55;cursor:wait}a{color:#087977;font-weight:600}audio{width:100%}.notice,.error{padding:10px;border-radius:8px;background:#e7f6f3}.error{background:#fff1f2;color:#9a2531}@media(max-width:780px){.grid{grid-template-columns:1fr}.voice-studio{padding:16px}}
`]})
export class VoiceStudioPageComponent{
 readonly context=inject(ChannelContextService);private http=inject(HttpClient);private destroy=inject(DestroyRef);
 readonly busy=signal(false);readonly error=signal('');readonly message=signal('');readonly audio=signal('');
 readonly previewStatus=signal('');readonly previewError=signal('');
 readonly providers=signal<{provider:string;status:string;detail?:string}[]>([]);
 readonly emotions=['neutral','suspense','fear','anger','sadness','calm','excited'];
 readonly shortSample='कौन है वहाँ?';
 form=defaultStudio();sample=this.shortSample;pronunciations='';
 private sequence=0;private dead=false;private previewTicker?:ReturnType<typeof setInterval>;
 constructor(){
  // Only a real channel change should reset the preview. Reading audio() inside
  // this effect would subscribe to the generated blob and immediately revoke it.
  effect(()=>{const channel=this.context.selectedChannelId();untracked(()=>{
    this.form=defaultStudio();this.pronunciations='';
    if(channel)void this.load();
    else{this.sequence++;clearInterval(this.previewTicker);this.resetPreview();this.busy.set(false);this.providers.set([]);}
  })});
  this.destroy.onDestroy(()=>{this.dead=true;this.sequence++;clearInterval(this.previewTicker);this.clearAudio()});
 }
 private endpoint(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId()+'/production-studio'}
 private headers(){return new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}
 private async fail(e:unknown,token:number,target=this.error){
  const err=e as HttpErrorResponse;
  let detail=err.error?.message??err.message??'Request failed. Check local provider logs.';
  // Angular treats error responses as Blobs too when requesting a WAV.
  if(err.error instanceof Blob){
    try{const body=JSON.parse(await err.error.text());if(typeof body.message==='string')detail=body.message;}catch{/* keep HTTP status text */}
  }
  if(token===this.sequence&&!this.dead)target.set(detail);
 }
 private clearAudio(){const source=this.audio();if(source)URL.revokeObjectURL(source);this.audio.set('')}
 private resetPreview(){this.clearAudio();this.previewStatus.set('');this.previewError.set('')}
 playbackFailed(){this.previewError.set('The browser could not play this recording. Download the WAV to inspect it or try another voice.');}
 voices(){return choices[this.form.voice.provider]}
 changeProvider(){this.form.voice.narrator=this.voices()[0].id}
 async load(){clearInterval(this.previewTicker);const token=++this.sequence;this.resetPreview();this.busy.set(true);this.error.set('');this.message.set('');try{const result=await firstValueFrom(this.http.get<{preferences:StudioPreferences|null;providers:{provider:string;status:string;detail?:string}[]}>(this.endpoint(),{withCredentials:true}));if(this.dead||token!==this.sequence)return;this.providers.set(result.providers);if(result.preferences){this.form=result.preferences;this.pronunciations=(this.form.voice.pronunciations??[]).map(p=>p.original+' = '+p.spoken).join('\n')}}catch(e){if(token===this.sequence)await this.fail(e,token)}finally{if(token===this.sequence)this.busy.set(false)}}
 private data(){const pronunciations=this.pronunciations.split('\n').filter(s=>s.trim()).map(s=>{const i=s.indexOf('=');if(i<1||!s.slice(i+1).trim())throw new Error('Use phrase = pronunciation on each line.');return {original:s.slice(0,i).trim(),spoken:s.slice(i+1).trim()}});return {...this.form,voice:{...this.form.voice,pronunciations}}}
 async save(){const token=this.sequence;this.busy.set(true);this.error.set('');this.message.set('');try{await firstValueFrom(this.http.post(this.endpoint(),this.data(),{withCredentials:true,headers:this.headers()}));if(token===this.sequence)this.message.set('Saved for new episodes.')}catch(e){if(token===this.sequence)await this.fail(e,token)}finally{if(token===this.sequence)this.busy.set(false)}}
 async preview(){
  const token=this.sequence;this.resetPreview();this.busy.set(true);this.error.set('');this.message.set('');const started=Date.now();
  const provider=this.form.voice.provider;
  const status=()=>{if(token===this.sequence&&!this.dead)this.previewStatus.set('Recording locally with '+provider+' ('+Math.floor((Date.now()-started)/1000)+'s elapsed). '+(provider==='indic-parler'?'CPU synthesis may take several minutes.':'Please wait.'))};
  status();const ticker=this.previewTicker=setInterval(status,1000);
  try{
    const blob=await firstValueFrom(this.http.post(this.endpoint()+'/voice-preview',{voice:this.data().voice,text:this.sample},{withCredentials:true,headers:this.headers(),responseType:'blob'}));
    // A successful HTTP status alone does not guarantee usable audio.
    const header=new Uint8Array(await blob.slice(0,12).arrayBuffer());
    if(blob.size<44||String.fromCharCode(...header.slice(0,4))!=='RIFF'||String.fromCharCode(...header.slice(8,12))!=='WAVE')throw new Error('The voice service returned a successful response but not a WAV recording. Check the provider logs.');
    if(token===this.sequence&&!this.dead){
      this.audio.set(URL.createObjectURL(new Blob([blob],{type:'audio/wav'})));
      this.previewStatus.set('Recording ready. Listen and compare delivery before saving.');
    }
  }catch(e){
    if(token===this.sequence&&!this.dead){await this.fail(e,token,this.previewError);if(token===this.sequence)this.previewStatus.set('');}
  }finally{clearInterval(ticker);if(token===this.sequence&&!this.dead)this.busy.set(false)}
 }
}
