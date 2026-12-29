import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';

const labels:Record<string,string>={atmosphere:'2D atmosphere (lighting, depth and foreground effects)',id:'Reference ID',sceneId:'Plot scene ID',title:'Title',logline:'One-line premise',treatment:'Plot treatment (summary)',ending:'Ending and resolution',rules:'Story rules',clues:'Clues and payoffs',setup:'Clue / setup',payoff:'Payoff',scenes:'Plot scenes',manuscript:'Full spoken passage (in order)',speaker:'Speaker name (narrator or exact character name)',assets:'Visual asset inventory',objects:'Important objects',entities:'Supernatural elements',locations:'Locations',orderedSpeech:'Approved spoken lines (locked to story)',durationSeconds:'Duration (seconds)',event:'What happens',purpose:'Why this scene matters',emotion:'Emotional tone',musicMood:'Background music mood (Auto follows situation)',name:'Name',role:'Role in the story',age:'Age',appearance:'Appearance',clothing:'Clothing',hairstyle:'Hair',skinTone:'Skin tone',voice:'Voice direction',voiceModel:'Character voice',voiceEmotion:'Voice emotion',voicePace:'Voice delivery speed',layers:'2D character layers (arrangement and movement)',x:'Horizontal position (0–1)',bottom:'Foot position (1 = bottom of frame)',height:'Character height (relative to frame)',motion:'Cutout motion',view:'Sprite expression / pose',blink:'Blink (requires matching eyes-closed sprite)',lipSync:'Mouth animation (requires matching speaking sprite and dialogue)',expressions:'Expressions',poses:'Poses',description:'Description',lighting:'Lighting',palette:'Color palette',timeOfDay:'Time of day',props:'Props',continuity:'Continuity notes',environmentIds:'Location IDs',characterIds:'Character IDs',environmentId:'Location ID',dialogues:'Dialogues (spoken after narration)',characterId:'Speaker ID',text:'Spoken text',action:'Action',narration:'Spoken narration',shots:'Camera shots',framing:'Framing',characterView:'Character reference view (auto recommended)',camera:'Camera movement',imagePrompt:'Image description (English)',motionPrompt:'Motion direction (English)',soundCues:'Sound cues',offsetSeconds:'Start time in shot (seconds)',engine:'Preferred visual treatment',effect:'Sound effect (none = idea only)'};
const choices:Record<string,string[]>={atmosphere:['none','fog','rain','dust','uneasy-light','night'],musicMood:['auto','silence','calm','mystery','suspense','fear','chase','sadness','hope'],characterView:['auto','reference','front','three-quarter','profile','back','fear','anger','pose'],voiceModel:['default','hi_IN-rohan-medium','hi_IN-pratham-medium','hi_IN-priyamvada-medium','parler-rohit','parler-divya','parler-aman','parler-rani'],voiceEmotion:['neutral','suspense','fear','anger','sadness','calm','excited'],voicePace:['slow','normal','fast'],motion:['still','breathe','slide-left','slide-right','lean-in','recoil'],view:['base','fear','anger','profile','back','seated'],lipSync:['off','amplitude'],blink:['off','sprite'],framing:['wide','medium','close-up','detail','over-the-shoulder'],camera:['static','slow-push','slow-pull','pan-left','pan-right'],engine:['still-motion','ltx','layered-2d'],effect:['auto','none','phone-vibration','clock-tick','footstep','electrical-hum','wind','door-creak','door-knock','rain','thunder','heartbeat']};
@Component({selector:'episode-editor',standalone:true,imports:[FormsModule],template:`
  @if(isArray(value)){
    @if(field==='shots' && value.length){<div class="timeline" aria-label="Shot sequence">@for(shot of value;track $index;let i=$index){<div [style.flexGrow]="shot.durationSeconds||1" [title]="shot.id+' · '+shot.durationSeconds+'s · '+shot.camera"><strong>{{shot.id}}</strong><small>{{start(i)}}–{{start(i+1)}}s · {{shot.framing}}</small></div>}</div>}
    <div class="items">@for(item of value; track $index;let i=$index){
      <div class="item">
        @if(isObject(item)){
          <div class="item-title"><strong>{{item.name || item.title || item.id || item.sceneId || ('Item '+(i+1))}}</strong><button type="button" class="remove" (click)="remove(i)" [disabled]="readonly">Remove</button></div>
          <episode-editor [value]="item" [readonly]="readonly" (changed)="changed.emit()"/>
        }@else{
          <div class="line"><input [attr.aria-label]="label(field)+' '+(i+1)" [(ngModel)]="value[i]" [disabled]="readonly" (ngModelChange)="changed.emit()"><button type="button" class="remove" (click)="remove(i)" [disabled]="readonly">Remove</button></div>
        }
      </div>
    }@empty{<p class="muted">No entries yet.</p>}</div>
    @if(!readonly){<button class="add" type="button" (click)="add()">+ Add {{itemLabel(field)}}</button>}
  }@else if(isObject(value)){
    <div class="fields">@for(key of keys(value);track key){
      @if(isObject(value[key])||isArray(value[key])){
        <details open><summary>{{label(key)}}</summary><episode-editor [field]="key==='characters'&&'objects' in value?'assetCharacters':key" [value]="value[key]" [readonly]="readonly||key==='orderedSpeech'" (changed)="changed.emit()"/></details>
      }@else{
        <label>{{label(key)}}
          @if(options(key);as opts){
            <select [ngModel]="value[key] ?? (['characterView','musicMood'].includes(key)?'auto':key==='atmosphere'?'none':key==='blink'?'off':key==='effect'?'auto':'')" [disabled]="readonly" (ngModelChange)="value[key]=$event; changed.emit()">@for(opt of opts;track opt){<option [value]="opt">{{opt}}</option>}</select>
          }@else if(typeofValue(value[key])==='number'){
            <input type="number" [step]="['x','bottom','height'].includes(key)?0.01:1" [(ngModel)]="value[key]" [disabled]="readonly" (ngModelChange)="changed.emit()">
          }@else{
            <textarea [rows]="long(key)?4:1" [(ngModel)]="value[key]" [disabled]="readonly" (ngModelChange)="changed.emit()"></textarea>
          }
        </label>
      }
    }</div>
  }
`,styles:[`
:host{display:block}.timeline{display:flex;overflow-x:auto;gap:4px;margin-bottom:12px}.timeline>div{min-width:100px;flex-basis:0;background:#eef0ff;border-left:3px solid #6558dc;padding:8px;border-radius:5px}.timeline small,.timeline strong{display:block;font-size:11px}.fields{display:grid;gap:13px;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))}.fields label{display:grid;gap:6px;font-size:13px;color:#354256;font-weight:600}.fields details{grid-column:1/-1;border:1px solid #e3e8ef;border-radius:10px;padding:12px;background:#f8fafc}.fields summary{cursor:pointer;font-weight:650;margin-bottom:10px}.items{display:grid;gap:10px}.item{background:white;border:1px solid #e3e8ef;border-radius:10px;padding:12px}.item-title,.line{display:flex;gap:10px;align-items:center;justify-content:space-between;margin-bottom:8px}.line{margin:0}.line input{flex:1;min-width:0}input,textarea,select{width:100%;box-sizing:border-box;padding:9px;border-radius:7px;border:1px solid #cbd5e1;background:white;font:inherit;color:#172039}textarea{resize:vertical;font-weight:400}input:disabled,textarea:disabled,select:disabled{color:#334155;background:#f8fafc}button{cursor:pointer;border-radius:7px;padding:8px 12px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:12px}.add{margin-top:8px;color:#5146be}.remove{color:#a12828}.muted{color:#64748b;font-size:13px}
`]})
export class EpisodeFieldEditorComponent{
  @Input({required:true}) value:any;
  @Input() field='';@Input() readonly=false;
  @Output() changed=new EventEmitter<void>();
  isArray=Array.isArray;isObject=(x:unknown)=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  keys=(x:object)=>'framing' in x&&'imagePrompt' in x?[...new Set([...Object.keys(x),'characterView','musicMood',...((x as any).engine==='layered-2d'?['atmosphere']:[])])]:'characterId' in x&&'motion' in x?[...new Set([...Object.keys(x),'blink'])]:'offsetSeconds' in x&&'description' in x?[...new Set([...Object.keys(x),'effect'])]:'orderedSpeech' in x?Object.keys(x).filter(k=>k!=='narration'&&k!=='dialogues'):Object.keys(x);typeofValue=(x:unknown)=>typeof x;
  label=(key:string)=>labels[key]??key; options=(key:string)=>choices[key];
  long=(key:string)=>!['id','sceneId','title','name','age','skinTone','hairstyle','timeOfDay','emotion','characterId','environmentId'].includes(key);
  itemLabel(key:string){return ({characters:'character',environments:'location',screenplay:'screenplay scene',shots:'shot',shotGroups:'shot group',scenes:'plot scene',clues:'clue',dialogues:'dialogue',soundCues:'sound cue'} as Record<string,string>)[key]??'entry'}
  add(){
    // Clone a structural template, not existing creative values.
    const templates:Record<string,unknown>={
      characters:{id:'CHAR'+String(this.value.length+1).padStart(3,'0'),name:'',role:'',age:'',appearance:'',clothing:'',hairstyle:'',skinTone:'',personality:'',voice:'',voiceModel:'default',expressions:[],poses:[]},
      environments:{id:'ENV'+String(this.value.length+1).padStart(3,'0'),name:'',description:'',lighting:'',palette:'',timeOfDay:'',props:[],continuity:''},
      scenes:{id:'SC'+String(this.value.length+1).padStart(3,'0'),title:'',durationSeconds:10,event:'',purpose:'',emotion:'',...(this.value.some((s:any)=>s.manuscript)?{manuscript:[{speaker:'narrator',text:''}],assets:{characters:[],locations:[],objects:[],entities:[]}}:{})},
      manuscript:{speaker:'narrator',text:''},assetCharacters:{name:'',description:''},objects:{name:'',description:''},entities:{name:'',description:''},locations:{name:'',description:''},
      clues:{setup:'',payoff:''},dialogues:{characterId:'CHAR001',text:''},soundCues:{description:'',offsetSeconds:0,effect:'auto'},layers:{characterId:'CHAR001',view:'base',lipSync:'off',x:0.5,bottom:0.94,height:0.64,motion:'breathe'},
      screenplay:{sceneId:'SC'+String(this.value.length+1).padStart(3,'0'),environmentIds:[],characterIds:[],narration:'',dialogues:[],action:'',continuity:''},
      shotGroups:{sceneId:'SC'+String(this.value.length+1).padStart(3,'0'),shots:[]},
      shots:{id:'SC001-SH'+String(this.value.length+1).padStart(2,'0'),durationSeconds:5,environmentId:'ENV001',characterIds:[],action:'',emotion:'',musicMood:'auto',framing:'medium',characterView:'auto',camera:'static',imagePrompt:'',motionPrompt:'',narration:'',soundCues:[],continuity:'',engine:'still-motion'},
    };
    this.value.push(templates[this.field]??'');this.changed.emit();
  }
  start(i:number){return this.value.slice(0,i).reduce((sum:number,s:any)=>sum+(Number(s.durationSeconds)||0),0)}
  remove(i:number){this.value.splice(i,1);this.changed.emit()}
}
