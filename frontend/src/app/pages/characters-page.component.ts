import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';

const groups = [
  {label:'Identity',fields:[['role','Story role'],['age','Age'],['gender','Gender'],['occupation','Occupation'],['region','Region / ethnicity'],['height','Height'],['build','Body build']]},
  {label:'Face & body',fields:[['face','Face shape'],['skinTone','Skin tone'],['eyes','Eyes'],['eyebrows','Eyebrows'],['hair','Hair / hairstyle'],['facialHair','Facial hair'],['identifyingFeatures','Distinctive features (or none)'],['posture','Posture'],['hands','Hands']]},
  {label:'Wardrobe & props',fields:[['upperClothing','Upper clothing'],['lowerClothing','Lower clothing'],['footwear','Footwear'],['accessories','Accessories / props']]},
  {label:'Story, voice & visual direction',fields:[['personality','Personality'],['backstory','Backstory'],['emotionalArc','Emotional arc'],['voiceDirection','Voice direction'],['dialect','Language / dialect'],['visualStyle','Visual style'],['continuity','Continuity rules']]}
];
const required = new Set(['age','gender','region','height','build','face','skinTone','eyes','hair','identifyingFeatures','upperClothing','lowerClothing','footwear','role','personality','voiceDirection','visualStyle']);
const views = [
  {key:'reference',label:'Identity portrait',note:'Clear face, neutral expression'},
  {key:'front',label:'Full body front',note:'Head to shoes, natural standing pose'},
  {key:'three-quarter',label:'Three-quarter view',note:'Face and shoulders at an angle'},
  {key:'profile',label:'Side profile',note:'Face from the side'},
  {key:'back',label:'Full body back',note:'Rear view, same wardrobe'},
  {key:'fear',label:'Fear expression',note:'Natural worried expression'},
  {key:'anger',label:'Anger expression',note:'Controlled tense expression'},
  {key:'pose',label:'Seated pose',note:'Full body, relaxed hands'}
];
interface Asset {id:string;kind:string;metadata:{review?:string;sourceReferenceId?:string;sourceWardrobeId?:string;wardrobeConditioned?:boolean;sourceViewIds?:string[];provider?:string;comments?:string;referenceMethod?:string;poseGuided?:boolean;characterView?:string}}
interface Version {id:string;version:number;sheetRevision:number;profile?:Record<string,any>;approved:boolean;assets:Asset[];review?:{id:string;status:string;comments?:string}|null;ageDescription?:string;hairstyle?:string;skinTone?:string;personality?:string}
interface Character {id:string;name:string;description:string;status:string;versions:Version[]}
const API='http://localhost:3000/api/v1';
const emptyProfile=():Record<string,any>=>({...Object.fromEntries(groups.flatMap(g=>g.fields.map(([key])=>[key,'']))),voiceModel:'default',expressions:[],poses:[]});
@Component({
  standalone:true,imports:[FormsModule,RouterLink],
  template:`
  <main class="page">
    <header><div><h1>Character Studio</h1><p>Build a reusable character profile, review eight consistent views, then approve the character sheet.</p></div><button class="primary" [disabled]="busy()||!channel()" (click)="startNew()">+ New character</button></header>
    @if(error()){<div class="alert error" role="alert">{{error()}}</div>}
    @if(message()){<div class="alert" role="status" aria-live="polite">{{message()}}</div>}
    @if(!channel()){<section class="panel">Select a channel to begin.</section>}
    @else{
      <div class="studio">
        <aside class="panel library">
          <h2>Characters <span>{{characters().length}}</span></h2>
          @for(c of characters();track c.id){
            <button class="character" [class.selected]="selectedId()===c.id" [disabled]="busy()" (click)="select(c.id)">
              @if(assetFor(c.versions[0],'reference');as a){<img [src]="assetUrl(c.id,a)" crossorigin="use-credentials" alt="">}
              @else{<span class="initial">{{c.name.charAt(0)}}</span>}
              <span><strong>{{c.name}}</strong><small>{{status(c.versions[0])}}</small><small>Version {{c.versions[0]?.version}} · {{approvedCount(c.versions[0])}}/8 views</small></span>
            </button>
          }@empty{<p>No characters yet. Create one to begin.</p>}
        </aside>
        <div class="detail">
          @if(editing()){
            <section class="panel">
              <h2>{{selected()?'Edit character profile':'Create character'}}</h2>
              @if(selected()){<p>Saving creates a new revision. Earlier approved images and versions remain available. Generate and review new images for the updated profile.</p>}
              <div class="form-grid"><label>Character name <input [(ngModel)]="name" maxlength="120" placeholder="Arvind Mishra" [disabled]="busy()"></label></div>
              <label>Character brief<textarea [(ngModel)]="description" maxlength="2000" rows="5" placeholder="Describe the character, their background, face, clothes and visual style." [disabled]="busy()"></textarea></label>
              <button class="secondary" [disabled]="busy()||name.trim().length<2||description.trim().length<10" (click)="draftProfile()">Generate profile from brief with AI</button>
              <p class="help">Review every field. The local model may make mistakes; you can edit all fields manually. Required fields are marked *.</p>
              @for(group of groups;track group.label){
                <section class="field-section"><h3>{{group.label}}</h3><div class="form-grid">
                  @for(field of group.fields;track field[0]){
                    <label>{{field[1]}}{{isRequired(field[0])?' *':''}} <input [(ngModel)]="profile[field[0]]" maxlength="700" [disabled]="busy()"></label>
                  }
                </div></section>
              }
              <div class="form-grid">
                <label>Voice model<select [(ngModel)]="profile['voiceModel']" [disabled]="busy()"><option value="default">Channel default</option><option value="hi_IN-rohan-medium">Hindi · Rohan</option><option value="hi_IN-pratham-medium">Hindi · Pratham</option><option value="hi_IN-priyamvada-medium">Hindi · Priyamvada</option><option value="parler-rohit">Indic Parler · Rohit</option><option value="parler-divya">Indic Parler · Divya</option><option value="parler-aman">Indic Parler · Aman</option><option value="parler-rani">Indic Parler · Rani</option></select></label>
                <label>Expressions (one per line)<textarea rows="3" [(ngModel)]="expressionText" [disabled]="busy()" placeholder="Neutral&#10;Afraid&#10;Angry"></textarea></label>
                <label>Poses (one per line)<textarea rows="3" [(ngModel)]="poseText" [disabled]="busy()" placeholder="Standing&#10;Seated"></textarea></label>
              </div>
              <p class="help">The standard visual sheet contains front, side, back, three-quarter, portrait, fear, anger and seated views. Additional expressions and poses are creative direction.</p>
              <div class="actions"><button class="primary" [disabled]="busy()||name.trim().length<2||description.trim().length<10" (click)="save()">Save profile & continue</button><button class="secondary" [disabled]="busy()" (click)="cancelEdit()">Cancel</button></div>
            </section>
          }@else if(selected();as c){
            @if(version();as v){
              <section class="panel overview">
                <div class="row"><div><h2>{{c.name}}</h2><p>{{status(v)}} · Revision {{v.version}}</p></div><button class="secondary" [disabled]="busy()||c.status==='ARCHIVED'" (click)="edit()">Edit / new revision</button></div>
                @if(c.versions.length>1){<label class="version">View revision<select [ngModel]="versionNumber()" (ngModelChange)="versionNumber.set(+$event)" [disabled]="busy()">@for(old of c.versions;track old.id){<option [ngValue]="old.version">Version {{old.version}} · {{status(old)}}</option>}</select></label>}
                @if(v.review?.comments){<p class="feedback">Review feedback: {{v.review?.comments}}</p>}
                @if(v.approved&&!complete(v)){<div class="alert error">This historical approval predates dual-reference validation or has missing views. It remains read-only; create a new revision for production-quality continuity.</div>}
                @if(versionNumber()!==c.versions[0]?.version){<p class="help">Historical revision (read only). Edit creates a revision from the latest profile.</p>}
                <details><summary>Character profile</summary>
                  @for(g of groups;track g.label){<h3>{{g.label}}</h3><dl>@for(f of g.fields;track f[0]){<div><dt>{{f[1]}}</dt><dd>{{v.profile?.[f[0]]||'Not specified'}}</dd></div>}</dl>}
                  <p>{{c.description}}</p>
                </details>
              </section>
              <section class="panel">
                <h2>Visual references</h2><p>1. Approve the identity portrait. 2. Generate or upload the full-body front wardrobe reference and approve the exact outfit. 3. Generate the remaining six views using both masters and pose guidance.</p><p class="help">Check <a routerLink="/providers">Models &amp; Providers</a> for character-view and pose model setup before running the batch. Do not approve a view that does not match its label.</p>
                @if(missing(v).length){<div class="alert error">Missing required profile fields: {{missing(v).join(', ')}}. Edit the profile before generating images.</div>}
                <div class="progress"><strong>{{approvedCount(v)}} of 8 views approved</strong><progress [value]="approvedCount(v)" max="8"></progress></div>
                <div class="actions"><button class="primary" [disabled]="!canChange()||!wardrobeApproved(v)||!hasMissing(v)" (click)="generateRemaining()">Generate missing views</button>@if(hasLegacy(v)){<button class="secondary" [disabled]="!canChange()||!wardrobeApproved(v)" (click)="generateRemaining(true)">Regenerate stale views</button>}<span class="help">One image at a time on your local GPU.</span></div>
                <div class="views">
                  @for(view of views;track view.key){
                    <article class="view">
                      <div class="row"><h3>{{view.label}}</h3><small>{{view.key==='reference'?'Identity master':view.key==='front'?'Wardrobe master':''}}</small></div>
                      @if(assetFor(v,view.key);as a){
                        <a [href]="assetUrl(c.id,a)" target="_blank" rel="noopener"><img [src]="assetUrl(c.id,a)" crossorigin="use-credentials" [alt]="view.label+' of '+c.name"></a>
                        @if(view.key!=='reference'&&a.metadata.referenceMethod==='img2img'){<p class="help">Old portrait-based image. Regenerate before using the sheet.</p>}
                        @if(a.metadata.characterView){<small>{{a.metadata.wardrobeConditioned?'Face + wardrobe + pose':a.metadata.poseGuided?'Pose-guided · face reference':'Fresh composition · face reference'}}</small>}
                        <div class="asset-state" [class.good]="a.metadata.review==='APPROVED'">{{a.metadata.review==='APPROVED'?'Approved':a.metadata.review==='CHANGES_REQUESTED'?'Changes requested':'Awaiting review'}} · {{a.metadata.provider||'Image'}}</div>
                        @if(!referenceCurrent(v,view.key)){<small class="error">Stale reference — regenerate before approval.</small>} @if(a.metadata.comments){<small>{{a.metadata.comments}}</small>}
                      }@else{<div class="placeholder">{{view.note}}<small>{{!canGenerate(v,view.key)?'Approve required masters first':'No image yet'}}</small></div>}
                      <div class="actions"><button class="secondary" [disabled]="!canChange()||!canGenerate(v,view.key)" (click)="generateView(view.key)">{{assetFor(v,view.key)?'Regenerate':'Generate'}}</button><label class="upload" [class.disabled]="!canChange()||!canGenerate(v,view.key)">Upload<input type="file" accept="image/png,image/jpeg" [disabled]="!canChange()||!canGenerate(v,view.key)" (change)="upload(view.key,$event)"></label></div>
                      @if(view.key==='reference'&&!assetFor(v,'reference')&&previousPortrait(c,v)){<button class="secondary" [disabled]="!canChange()" (click)="reusePortrait(c,v)">Reuse previous portrait</button>} @if(assetFor(v,view.key);as a){<div class="actions"><button class="secondary approve" [disabled]="!canChange()||!canGenerate(v,view.key)||!referenceCurrent(v,view.key)||a.metadata.review==='APPROVED'" (click)="reviewView(view.key,a,true)">Approve</button><button class="secondary" [disabled]="!canChange()||a.metadata.review==='CHANGES_REQUESTED'" (click)="reviewView(view.key,a,false)">Request changes</button></div>}
                    </article>
                  }
                </div>
                <p class="help">Compare the label, camera angle, body framing, pose, face, clothing and anatomy against the master. A rear view must not show a front face. Full-body views must show shoes. Feedback on rejected views is included when regenerating. If a view is wrong, regenerate or upload a corrected image. Replacing either master invalidates its dependent views and the compiled sheet. Approve actual angle, expression, anatomy and outfit; model checks do not verify visual quality.</p>
              </section>
              <section class="panel">
                <h2>Complete character sheet</h2><p>Step 4: Assemble the approved views into one labeled sheet. This does not require another AI generation.</p>
                @if(assetFor(v,'sheet');as sheet){<a [href]="assetUrl(c.id,sheet)" target="_blank" rel="noopener"><img class="sheet" [src]="assetUrl(c.id,sheet)" crossorigin="use-credentials" alt="Complete character sheet"></a><a [href]="assetUrl(c.id,sheet)" target="_blank" rel="noopener">Open full-size sheet</a>}
                @else{<div class="sheet-placeholder">Approve all eight views to assemble the sheet.</div>}
                <div class="actions"><button class="primary" [disabled]="!canChange()||approvedCount(v)!==8" (click)="compile()">Compile character sheet</button></div>
                <h3>Final review</h3>
                @if(v.approved&&complete(v)){<div class="alert good">Approved character sheet. Ready for use as a visual reference.</div>}
                @else if(v.review?.status==='PENDING'&&versionNumber()===c.versions[0]?.version){
                  <label>Review comments (optional for approval)<textarea rows="2" [(ngModel)]="comments" maxlength="1000" [disabled]="busy()" placeholder="Specify what needs correction"></textarea></label>
                  <div class="actions"><button class="primary" [disabled]="busy()||!complete(v)" (click)="finalReview('APPROVED')">Approve complete character</button><button class="secondary" [disabled]="busy()||!comments.trim()" (click)="finalReview('CHANGES_REQUESTED')">Request changes</button><button class="secondary" [disabled]="busy()||!comments.trim()" (click)="finalReview('REJECTED')">Reject revision</button></div>
                }@else{<p class="help">To make corrections, choose Edit / new revision.</p>}
              </section>
            }
          }@else{<section class="panel empty"><h2>Start with a character profile</h2><p>Select an existing character to repair or review its sheet, or create a new character.</p><button class="primary" [disabled]="busy()" (click)="startNew()">Create character</button></section>}
        </div>
      </div>
    }
  </main>`,
  styles:[`
    :host{display:block}.page{padding:28px 32px;color:#182337}header,.row,.actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}header{margin-bottom:22px}h1,h2,h3,p{margin:0}h1{font-size:30px}h2{font-size:20px}h3{font-size:15px}p{color:#64748b;line-height:1.5;margin-top:7px}button,.upload{border:1px solid #dfe4ed;border-radius:8px;padding:9px 13px;font:inherit;font-size:13px;cursor:pointer;background:white;color:#27354a}button:disabled,.disabled{opacity:.48;cursor:not-allowed}.primary{background:#6254d9;border-color:#6254d9;color:white;font-weight:600}.secondary:hover:not(:disabled){border-color:#6254d9}.studio{display:grid;grid-template-columns:minmax(190px,245px) minmax(0,1fr);gap:18px;align-items:start}.panel{background:white;border:1px solid #e2e7ef;border-radius:12px;padding:20px;min-width:0}.library{padding:14px;position:sticky;top:12px}.library h2{font-size:16px;display:flex;justify-content:space-between;margin-bottom:12px}.library h2 span{color:#64748b}.character{display:flex;align-items:center;text-align:left;width:100%;gap:10px;padding:10px;margin-bottom:7px;border:1px solid transparent}.character.selected{background:#f0eeff;border-color:#d3cdfb}.character strong,.character small{display:block}.character small{color:#64748b;font-size:11px;margin-top:3px}.character img,.initial{width:43px;height:48px;border-radius:7px;object-fit:cover;flex-shrink:0}.initial{background:#eae7ff;display:grid;place-items:center;font-weight:700}.detail{display:grid;gap:16px;min-width:0}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;margin:12px 0}label{display:block;font-size:13px;font-weight:600;margin:12px 0}input:not([type=file]),textarea,select{display:block;box-sizing:border-box;width:100%;border:1px solid #dfe4ed;border-radius:7px;padding:10px 11px;margin-top:6px;font:inherit;font-weight:400;color:#182337;background:#fff}textarea{resize:vertical}.field-section{border-top:1px solid #edf0f4;padding-top:14px;margin-top:18px}.field-section label,.form-grid label{margin:0}.help,small{font-size:12px;color:#64748b;line-height:1.5}.actions{justify-content:flex-start;margin-top:12px;gap:8px}.alert{padding:11px 14px;border-radius:8px;background:#edf1ff;color:#41419b;margin:12px 0;font-size:13px;overflow-wrap:anywhere}.error{background:#fff0ed;color:#a43b2d}.good,.approve{color:#157a45}.feedback{background:#fff7e9;padding:10px;border-radius:8px}.progress{display:flex;align-items:center;gap:12px;margin-top:16px;font-size:13px}progress{flex:1;accent-color:#6254d9}.views{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:16px}.view{border:1px solid #e2e7ef;border-radius:10px;padding:10px;display:flex;flex-direction:column;min-width:0}.view h3{font-size:14px}.view .row{margin-bottom:8px}.view img,.placeholder{width:100%;aspect-ratio:2/3;object-fit:contain;background:#182235;border-radius:7px}.placeholder{display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;box-sizing:border-box;color:#64748b;background:#f0f2f7;padding:12px;font-size:13px}.placeholder small{margin-top:8px}.view .actions{margin-top:9px}.view button,.view .upload{font-size:12px;padding:7px 10px}.upload{margin:0;font-weight:400;position:relative}.upload input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%}.asset-state{margin:7px 0;font-size:12px;color:#64748b}.asset-state.good{color:#157a45}.sheet{display:block;width:100%;max-width:1280px;margin:14px 0;border-radius:8px}.sheet-placeholder{padding:28px;text-align:center;background:#f4f6fa;border-radius:8px;margin-top:12px;color:#64748b}.version{max-width:260px}details{margin-top:14px}summary{cursor:pointer;font-weight:600}dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}dt{color:#657286;font-size:12px}dd{margin:4px 0;font-size:13px;overflow-wrap:anywhere}.empty{text-align:center;padding:50px 22px}.empty button{margin-top:16px}@media(max-width:1150px){.views{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:800px){.page{padding:16px}.studio{grid-template-columns:1fr}.library{position:static}.form-grid,.views{grid-template-columns:1fr 1fr}}@media(max-width:480px){.form-grid,.views,dl{grid-template-columns:1fr}}
  `]
})
export class CharactersPageComponent {
  private http=inject(HttpClient); private route=inject(ActivatedRoute);
  readonly context=inject(ChannelContextService); readonly channel=this.context.selectedChannelId;
  readonly characters=signal<Character[]>([]); readonly selectedId=signal(''); readonly versionNumber=signal(0);
  readonly selected=computed(()=>this.characters().find(c=>c.id===this.selectedId()));
  readonly version=computed(()=>this.selected()?.versions.find(v=>v.version===this.versionNumber()));
  readonly editing=signal(false); readonly busy=signal(false); readonly error=signal(''); readonly message=signal('');
  readonly groups=groups; readonly views=views;
  name=''; description=''; profile=emptyProfile(); expressionText=''; poseText=''; comments='';
  private epoch=0;
  constructor(){effect(()=>{this.context.channelVersion();const id=this.channel(); untracked(()=>{
    this.epoch++; this.characters.set([]);this.selectedId.set('');this.editing.set(false);this.busy.set(false);this.error.set('');this.message.set('');
    if(id){const e=this.epoch;this.busy.set(true);void this.refresh(id,e,this.route.snapshot.queryParamMap.get('characterId')||'').catch(err=>{if(e===this.epoch)this.error.set(this.errorText(err))}).finally(()=>{if(e===this.epoch)this.busy.set(false)});}
  })})}
  private options(){return {withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}}
  private endpoint(channel=this.channel()){return API+'/channels/'+channel+'/characters'}
  assetUrl(id:string,a:Asset){return this.endpoint()+'/'+id+'/assets/'+a.id+'/file'}
  assetFor(v:Version|undefined,key:string){return v?.assets?.find(a=>a.kind===key)}
  masterApproved(v:Version){return this.assetFor(v,'reference')?.metadata.review==='APPROVED'}
  wardrobeApproved(v:Version){return this.masterApproved(v)&&this.assetFor(v,'front')?.metadata.review==='APPROVED'&&this.referenceCurrent(v,'front')}
  canGenerate(v:Version,key:string){return key==='reference'||(key==='front'?this.masterApproved(v):this.wardrobeApproved(v))}
  referenceCurrent(v:Version|undefined,key:string){const a=this.assetFor(v,key);return !!a&&(key==='reference'||a.metadata.sourceReferenceId===this.assetFor(v,'reference')?.id&&(key==='front'||!!a.metadata.sourceWardrobeId&&a.metadata.sourceWardrobeId===this.assetFor(v,'front')?.id))}
  approvedCount(v:Version|undefined){return views.filter(view=>this.assetFor(v,view.key)?.metadata.review==='APPROVED'&&this.referenceCurrent(v,view.key)).length}
  complete(v:Version){const sheet=this.assetFor(v,'sheet');return !!sheet&&this.approvedCount(v)===8&&JSON.stringify(sheet.metadata.sourceViewIds)===JSON.stringify(views.map(view=>this.assetFor(v,view.key)?.id))}
  missing(v:Version){return [...required].filter(k=>!String(v.profile?.[k]||'').trim()||/^(not specified|unknown|unspecified)$/i.test(String(v.profile?.[k]).trim())).map(k=>groups.flatMap(g=>g.fields).find(f=>f[0]===k)?.[1]||k)}
  isRequired(k:string){return required.has(k)}
  status(v:Version|undefined){if(!v)return 'No revision';if(v.approved)return this.complete(v)?'Approved':'Legacy approval · sheet missing';return v.review?.status==='CHANGES_REQUESTED'?'Changes requested':v.review?.status==='REJECTED'?'Rejected':'Draft · needs review'}
  canChange(){let v=this.version();return !!v&&!this.busy()&&!v.approved&&v.review?.status==='PENDING'&&this.selected()?.versions[0]?.id===v.id&&this.missing(v).length===0}
  hasMissing(v:Version){return views.some(view=>!this.assetFor(v,view.key)||this.assetFor(v,view.key)?.metadata.review==='CHANGES_REQUESTED')}
  hasLegacy(v:Version){return views.some(view=>!['reference','front'].includes(view.key)&&!!this.assetFor(v,view.key)&&!this.referenceCurrent(v,view.key))}
  private async refresh(channel:string,e:number,id=this.selectedId(),version?:number){const data=await firstValueFrom(this.http.get<Character[]>(this.endpoint(channel),{withCredentials:true}));if(e!==this.epoch)return;this.characters.set(data);const c=data.find(x=>x.id===id)||data[0];this.selectedId.set(c?.id||'');this.versionNumber.set(version&&c?.versions.some(v=>v.version===version)?version:c?.versions[0]?.version||0)}
  select(id:string){this.selectedId.set(id);this.versionNumber.set(this.selected()?.versions[0]?.version||0);this.editing.set(false);this.comments='';this.error.set('');this.message.set('')}
  startNew(){this.selectedId.set('');this.name='';this.description='';this.profile=emptyProfile();this.expressionText='';this.poseText='';this.editing.set(true);this.error.set('');this.message.set('')}
  edit(){const c=this.selected(),v=c?.versions[0];if(!c||!v)return;this.name=c.name;this.description=c.description;this.profile={...emptyProfile(),...(v.profile||{})};this.expressionText=(this.profile['expressions']||[]).join('\n');this.poseText=(this.profile['poses']||[]).join('\n');this.editing.set(true);this.error.set('');this.message.set('')}
  cancelEdit(){this.editing.set(false);if(!this.selectedId()&&this.characters()[0])this.select(this.characters()[0].id)}
  private errorText(e:any){const msg=e?.error?.message||e?.message||'Operation failed. Check the server logs and try again.';return Array.isArray(msg)?msg.join('; '):String(msg)}
  private async run(fn:(channel:string,e:number)=>Promise<void>){if(this.busy()||!this.channel())return;const e=this.epoch,ch=this.channel();this.busy.set(true);this.error.set('');this.message.set('');try{await fn(ch,e)}catch(err){if(e===this.epoch)this.error.set(this.errorText(err))}finally{if(e===this.epoch)this.busy.set(false)}}
  private lines(s:string){return s.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)}
  private profileData(){return {...this.profile,expressions:this.lines(this.expressionText),poses:this.lines(this.poseText)}}
  draftProfile(){return this.run(async(ch,e)=>{this.message.set('Organizing the character brief with the local AI model…');const result=await firstValueFrom(this.http.post<{profile:Record<string,any>}>(this.endpoint(ch)+'/draft-profile',{name:this.name,brief:this.description,existing:this.profileData()},this.options()));if(e!==this.epoch)return;this.profile={...emptyProfile(),...result.profile};this.expressionText=(result.profile['expressions']||[]).join('\n');this.poseText=(result.profile['poses']||[]).join('\n');this.message.set('Profile drafted. Review details before saving.')})}
  save(){return this.run(async(ch,e)=>{const existing=this.selected();const payload={name:this.name.trim(),description:this.description.trim(),profile:this.profileData(),...(existing?{expectedVersion:existing.versions[0].version}:{})};const r=await firstValueFrom(this.http.post<Character|Version>(this.endpoint(ch)+(existing?'/'+existing.id+'/versions':''),payload,this.options()));if(e!==this.epoch)return;await this.refresh(ch,e,existing?.id||r.id);if(e!==this.epoch)return;this.editing.set(false);this.comments='';this.message.set('Profile saved. Complete required fields, then generate the identity portrait.')})}
  private versionBase(ch:string,c:Character,v:Version){return this.endpoint(ch)+'/'+c.id+'/versions/'+v.version}
  private current(){const c=this.selected(),v=this.version();if(!c||!v)throw new Error('Select a character revision');return {c,v}}
  generateView(key:string){if(!this.canChange())return; if(['reference','front'].includes(key)&&this.assetFor(this.version(),key)&&!window.confirm('Replacing this master removes all active dependent views and the compiled sheet. Continue?'))return;return this.run(async(ch,e)=>{const {c,v}=this.current();this.message.set('Generating '+views.find(x=>x.key===key)?.label+'…');await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/views/'+key+'/generate',{revision:v.sheetRevision},this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch)this.message.set('Image generated. Review it before approval.')})}
  generateRemaining(legacy=false){if(!this.canChange()||(legacy&&!window.confirm('Regenerate stale views? Their individual approvals and compiled sheet will need review again. The master stays unchanged.')))return;return this.run(async(ch,e)=>{for(const view of views.filter(x=>!['reference','front'].includes(x.key))){if(e!==this.epoch)return;const {c,v}=this.current(),a=this.assetFor(v,view.key);if(!this.canGenerate(v,view.key))continue;if(legacy?(!a||this.referenceCurrent(v,view.key)):!!a&&a.metadata.review!=='CHANGES_REQUESTED')continue;this.message.set('Generating '+view.label+'…');await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/views/'+view.key+'/generate',{revision:v.sheetRevision},this.options()));await this.refresh(ch,e,c.id,v.version)}if(e===this.epoch)this.message.set('Available views are ready for review. No images were automatically approved.')})}
  upload(key:string,event:Event){const input=event.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||!this.canChange())return;if(['reference','front'].includes(key)&&this.assetFor(this.version(),key)&&!window.confirm('Replacing this master removes dependent views. Continue?'))return;return this.run(async(ch,e)=>{const {c,v}=this.current();const data=new FormData();data.append('file',file);data.append('revision',String(v.sheetRevision));await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/views/'+key+'/upload',data,this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch)this.message.set('Image uploaded. Review it before approval.')})}
  reviewView(key:string,a:Asset,approved:boolean){if(!this.canChange())return;const comments=approved?'':window.prompt('What needs correction?', '') ;if(comments===null)return;if(!approved&&['reference','front'].includes(key)&&!window.confirm('Requesting changes to this master invalidates dependent views. Continue?'))return;return this.run(async(ch,e)=>{const {c,v}=this.current();await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/views/'+key+'/review',{revision:v.sheetRevision,assetId:a.id,approved,comments},this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch)this.message.set(approved?'Image approved.':'Changes requested. Regenerate or upload a corrected image.')})}
  previousPortrait(c:Character,v:Version){return c.versions.filter(x=>x.version<v.version).map(x=>this.assetFor(x,'reference')).find(a=>a?.metadata.review==='APPROVED')}
  reusePortrait(c:Character,v:Version){const previous=this.previousPortrait(c,v);if(!previous||!this.canChange()||!window.confirm('Copy the previous portrait into this revision for a new review? Check it against the current profile.'))return;return this.run(async(ch,e)=>{const blob=await firstValueFrom(this.http.get(this.assetUrl(c.id,previous),{withCredentials:true,responseType:'blob'}));if(e!==this.epoch)return;const data=new FormData();data.append('file',blob,'portrait.png');data.append('revision',String(v.sheetRevision));await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/views/reference/upload',data,this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch)this.message.set('Previous portrait copied. Review and approve it again.')})}
  compile(){if(!this.canChange())return;return this.run(async(ch,e)=>{const {c,v}=this.current();await firstValueFrom(this.http.post(this.versionBase(ch,c,v)+'/compile-sheet',{revision:v.sheetRevision},this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch)this.message.set('Character sheet compiled. Inspect the complete sheet before approving.')})}
  finalReview(status:string){return this.run(async(ch,e)=>{const {c,v}=this.current();if(!v.review)throw new Error('Review entry unavailable');await firstValueFrom(this.http.post(API+'/approvals/'+v.review.id+'/review',{status,comments:this.comments},this.options()));await this.refresh(ch,e,c.id,v.version);if(e===this.epoch){this.comments='';this.message.set(status==='APPROVED'?'Complete character approved.':'Review saved. Edit / new revision to fix the character.')}})}
}
