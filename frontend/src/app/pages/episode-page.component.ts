import {ResearchStrategyComponent,ResearchStrategy} from './research-strategy.component';
import type { StudioPreferences,StudioVoice } from './voice-studio-page.component';
import { Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
import { VideoProjectContextService } from '../video-project-context.service';
import { EpisodeFieldEditorComponent } from './episode-field-editor.component';
import { episodeHandoffReadiness, RequiredEpisodeReference } from '../episode-handoff-readiness';

const stages=[
  {id:'story',label:'Story & plot',desc:'Develop the hook, ending, clues and ordered plot, then write and approve a complete narrated manuscript before creating assets.',action:'Develop story'},
  {id:'characters',label:'Characters',desc:'Create a cast with consistent faces, clothing, personality and voice direction.',action:'Create character bible'},
  {id:'environments',label:'Locations',desc:'Define recurring environments, lighting and important props.',action:'Create environment bible'},
  {id:'screenplay',label:'Screenplay',desc:'Stage the story with approved assets. In full manuscript mode, narration and dialogue are carried forward exactly in their original order.',action:'Write scene'},
  {id:'shots',label:'Storyboard',desc:'Break each scene into camera shots, with timing, movement, references and audio cues.',action:'Plan shots'}
] as const;
type Stage=typeof stages[number]['id'];
interface Reference {approved:boolean;sha256:string;libraryVersionId?:string;generation?:{checkpoint:string;workflow?:string;poseGuided?:boolean;seed?:number};cutoutIssue?:string}
interface CreativeIssue {stage:Stage;severity:'blocker'|'warning';location:string;message:string}
interface Plan {creativeIssues?:CreativeIssue[];projectId:string; revision:number;brief:{premise:string;genre:string;durationSeconds:number;style:string;language:string;aspectRatio:string;storyMode?:string;visualMode?:string;voice?:StudioVoice;researchStrategy?:ResearchStrategy};content:Record<string,any>;approvedStages:string[];references:Record<string,Reference>;handoffScriptId:string|null}
interface ImportRun {status:string;mode:string;step:string;message?:string;error?:string;pauseRequested?:boolean}
interface ImportPreview {format:'manuscript'|'package';text?:string;package?:Record<string,any>;files:string[];ocr?:boolean}
interface Project {researchStrategy?:ResearchStrategy;projectId:string;title:string;ideaPremise?:string;language:string;aspectRatio:string;targetDuration:number;scriptId:string|null;productionMode:string;studioDefaults?:StudioPreferences;plan:Plan|null}
@Component({standalone:true,imports:[FormsModule,RouterLink,EpisodeFieldEditorComponent,ResearchStrategyComponent],template:`
<div class="episode">
  <a class="back" [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:projectId()}">← Back to video project</a>
  <header><div><h1>Guided episode studio</h1><p>Develop an original story, approve its creative assets, then send the shots to production.</p></div><button class="secondary" (click)="reload()" [disabled]="busy()">Refresh</button></header>
  @if(error()){<div class="error" role="alert">{{error()}}</div>}
  @if(message()){<div class="notice" role="status" aria-live="polite">{{message()}}</div>}
  @if(!context.selectedChannelId()){<div class="panel">Select a channel to begin. <a routerLink="/channels">Choose channel</a></div>}
  @else if(!projectId()){<div class="panel">Open a video project first. <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']">View projects</a></div>}
  @else if(project();as p){
    <h2 class="project-title">{{p.title}}</h2>
    @if(p.researchStrategy){<research-strategy [strategy]="p.plan?.brief?.researchStrategy??p.researchStrategy"/><p class="helper">AI-generated episodes use this frozen research strategy. Imported manuscripts retain their original story and are not rewritten to follow research.</p>}
    @if(importRun();as run){
      <section class="panel import-status" aria-live="polite">
        <div class="import-heading"><div><h2>Story-to-video preparation</h2><p>{{run.step}} · {{importStatusLabel(run.status)}}</p></div>
          @if(importActive()){<button class="secondary" [disabled]="busy()||run.pauseRequested" (click)="pauseImport()">{{run.pauseRequested?'Pausing after current task':'Pause after current task'}}</button>}
          @else if(run.status!=='COMPLETED'){<button class="primary" [disabled]="busy()||dirty()" (click)="resumeImport()">Resume preparation</button>}
        </div>
        @if(run.message){<p>{{run.message}}</p>}
        @if(run.error){<div class="error" role="alert">{{run.error}}</div>}
        @if(importActive()){<p>Your local providers may take several minutes per task. You can leave this page; progress is saved on the server.</p>}
        @else if(run.status==='WAITING_REVIEW'){<p>Use the editor below to review the requested step. Resume preparation when ready.</p>}
        @else if(run.status==='COMPLETED'){<a class="primary link" [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:p.projectId}">Open production workflow</a>}
      </section>
    }
    @if(importActive()){
      <div class="panel"><p>Preparing your episode. Editing is available after pausing or when a review is required.</p></div>
    }@else if(!plan()){
      @if(p.scriptId||p.productionMode!=='NARRATED_STORY'){
        <div class="panel"><h2>Start with a new narrated project</h2><p>This project has a script or uses silent animation. Existing projects are preserved. Create a narrated video project without a script to use the guided studio.</p><a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']">Return to projects</a></div>
      }@else{
        <div class="entry-options" role="group" aria-label="How to create this episode">
          <button [class.primary]="entryMode==='import'" [class.secondary]="entryMode!=='import'" (click)="entryMode='import'">Import a written story</button>
          <button [class.primary]="entryMode==='ai'" [class.secondary]="entryMode!=='ai'" (click)="entryMode='ai'">Create story with AI</button>
        </div>
        @if(entryMode==='import'){
          <section class="panel brief"><h2>Upload your story</h2>
            <p>Upload a finished, spoken manuscript from ChatGPT or any writing application. We keep the original words and prepare the episode assets and shots.</p>
            <label class="story-drop">Select story documents<input type="file" multiple accept=".txt,.md,.docx,.pdf,.json,.png,.jpg,.jpeg" [disabled]="busy()" (change)="previewImport($event)"><small>TXT, Markdown, Word, PDF, JSON or screenshot · up to 5 files, 20 MB total. Text files are joined in selected order. You may include character and location JSON bibles, or upload a complete structured JSON package.</small></label>
            @if(importPreview();as preview){
              <div class="notice">{{preview.files.join(', ')}} extracted. Review the source before starting.</div>
              @if(preview.format==='manuscript'){
                @if(preview.ocr){<div class="notice">OCR may misread Hindi or English. Correct the extracted words below before starting.</div>}
                @if(preview.package){<small>Included bibles: {{packageStages(preview)}}</small>}
                <label>Original manuscript<textarea rows="12" [(ngModel)]="importManuscript"></textarea></label>
                <label class="check"><input type="checkbox" [(ngModel)]="speakerLabels">Lines use explicit speaker labels (Name: dialogue or [Name])</label>
                <small>{{importWords()}} words · about {{importDuration()}} · Plain prose is treated as narration. Remove chat discussion, production notes and headings you do not want spoken.</small>
              }@else{
                <strong>{{preview.package?.['story']?.title}}</strong>
                <p>{{preview.package?.['story']?.scenes?.length}} scenes · supplied stages: {{packageStages(preview)}}</p>
                <details><summary>Review imported production package</summary><pre class="import-json">{{packageSummary(preview)}}</pre></details>
              }
            }
            <div class="two"><label>Genre<input [(ngModel)]="brief.genre"></label>
              <label>Animation type<select [(ngModel)]="brief.visualMode" (ngModelChange)="changeVisualMode()"><option value="layered-2d">2D illustrated cutout animation</option><option value="cinematic">Cinematic / AI motion</option></select></label></div>
            <label>Visual style<textarea rows="2" [(ngModel)]="brief.style"></textarea></label>
            <label>Preparation mode<select [(ngModel)]="importMode"><option value="automatic">Automatic creative preparation</option><option value="guided">Review each creative stage</option></select></label>
            <small>Language: {{p.language}} · Format: {{p.aspectRatio}} · Runtime follows the manuscript or structured scene timings. Generated references, media and final preview still require visual review. No automatic YouTube publishing.</small>
            <button class="primary" [disabled]="busy()||!importPreview()||!brief.genre.trim()||!brief.style.trim()||(importPreview()?.format==='manuscript'&&!importManuscript.trim())" (click)="startImport()">Start story-to-video preparation</button>
          </section>
        }@else{
        <section class="panel brief"><h2>Tell us about your episode</h2><p>You can begin with just an idea. No technical prompt or JSON is required.</p>
          <label>Story idea and approved research concept<textarea rows="8" [(ngModel)]="brief.premise" placeholder="A passenger waiting for the last train discovers a platform missing from the station map."></textarea></label>
          <div class="two"><label>Genre<input [(ngModel)]="brief.genre" list="genres"><datalist id="genres"><option value="Psychological horror"><option value="Mystery"><option value="Animated adventure"><option value="Moral story"></datalist></label>
            <label>Target duration (seconds)<input type="number" min="15" max="1800" [(ngModel)]="brief.durationSeconds"></label></div>
          <label>Writing depth<select [(ngModel)]="brief.storyMode"><option value="full-manuscript">Full cinematic manuscript (recommended)</option><option value="outline">Plot outline only (quick draft)</option></select></label>
          <small>Full manuscript writes the story scene by scene, including spoken dialogue, visual asset notes and a duration-based word target. It takes more local AI passes than an outline.</small>
          <label>Animation type<select [(ngModel)]="brief.visualMode" (ngModelChange)="changeVisualMode()"><option value="cinematic">Cinematic / AI motion</option><option value="layered-2d">2D illustrated cutout animation</option></select></label>
          <small><a [routerLink]="['/channels',context.selectedChannelId(),'voice-studio']">Change channel animation and voice defaults</a> · {{brief.voice?.provider||'Configured voice provider'}}</small>
          <label>Visual style<textarea rows="2" [(ngModel)]="brief.style"></textarea></label>
          <small>Language: {{p.language}} · Format: {{p.aspectRatio}} (from channel settings)</small>
          @if(isHindi()){<div class="notice"><strong>Test the whole workflow with a 45-second pilot</strong><p>Load an original Hindi horror story (not the full Platform Number 0 canon), character, location, screenplay and eight directed shots. No AI writing or media is generated yet. Do not generate the five prefilled creative steps again; review and approve them. Generate or upload the required reference images. In 2D mode, use full-body transparent cutouts or solid green-screen images.</p><button class="secondary" [disabled]="busy()" (click)="startPilot()">Load {{brief.visualMode==='layered-2d'?'2D':'cinematic'}} test pilot</button></div>}
          <button class="primary" [disabled]="busy()||!brief.premise.trim()||!brief.genre.trim()||!brief.style.trim()" (click)="start()">Start developing episode</button>
        </section>
        }
      }
    }@else if(plan();as ep){
      @if(ep.handoffScriptId){
        <section class="panel success"><h2>Episode sent to production</h2><p>The approved story and its shots are now linked to the existing video project. Start the hybrid workflow there to generate, review and render media.</p>
          <a class="primary link" [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{projectId:p.projectId}">Continue to production</a>
          <a class="secondary link" [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:p.projectId}">Review or regenerate shot assets</a>
        </section>
      }
      <div class="progress"><strong>{{ep.brief.visualMode==='layered-2d'?'2D cutout':'Cinematic'}} · </strong><strong>{{ep.approvedStages.length}} of 5 creative steps approved</strong><progress [value]="ep.approvedStages.length" max="5"></progress><small>Target {{ep.brief.durationSeconds}} seconds · revision {{ep.revision}}</small></div>
      <div class="workspace"><nav aria-label="Creative production steps">
        @for(step of steps;track step.id;let i=$index){
          <button [class.active]="stage()===step.id" [disabled]="busy()||!accessible(step.id)" (click)="select(step.id)">
            <span class="number">{{stepHasBlocker(step.id)?'!':ep.approvedStages.includes(step.id)?'✓':i+1}}</span><span><strong>{{step.label}}</strong><small>{{stepHasBlocker(step.id)?'Needs correction':ep.approvedStages.includes(step.id)?'Approved':accessible(step.id)?'Ready to work':'Complete previous step'}}</small></span>
          </button>
        }
        <div class="next"><strong>{{hasBlockers()?'Fix listed issues first':'Next: production'}}</strong><small>{{hasBlockers()?'Review steps marked Needs correction.':'Generate assets, review, edit and render.'}}</small></div>
      </nav>
      <section class="panel step">
        <h2>{{selectedStep().label}}</h2><p>{{selectedStep().desc}}</p>
        @if(ep.creativeIssues?.length&&stageIssues().length){<section class="review-panel" aria-label="Draft quality checks"><h3>Quality checks</h3>
          @for(issue of stageIssues();track $index){<div [class.error]="issue.severity==='blocker'" [class.notice]="issue.severity==='warning'"><strong>{{issue.severity==='blocker'?'Fix before approval':'Review'}} · {{issue.location}}</strong><div>{{issue.message}}</div></div>}
          @if(stage()==='characters'&&!ep.handoffScriptId&&invalidCastIds().length){<button class="secondary" [disabled]="busy()||dirty()||importActive()" (click)="removeInvalidCast()">Remove mistaken cast entries ({{invalidCastIds().length}})</button>}
          <small>Checks detect common text and composition problems. Only your review can confirm fluent Hindi and cinematic quality. Save edits to refresh these checks.</small>
        </section>}
        @if(!ep.handoffScriptId){
          @if(!ep.approvedStages.includes(stage())){
            <label>Optional creative direction<textarea rows="2" [(ngModel)]="direction" placeholder="For example: darker atmosphere, more natural conversations"></textarea></label>
            @if(stage()==='screenplay'||stage()==='shots'){
              <label>Plot scene<select [(ngModel)]="sceneId">@for(s of ep.content['story']?.scenes||[];track s.id){<option [value]="s.id">{{s.id}} — {{s.title}} ({{s.durationSeconds}}s)</option>}</select></label>
              <div class="actions"><button class="primary" (click)="generate(false)" [disabled]="busy()||dirty()||!sceneId">{{selectedStep().action}}</button><button class="secondary" (click)="generate(true)" [disabled]="busy()||dirty()">Generate remaining scenes</button></div>
              <small>{{(ep.content[stage()]||[]).length}} / {{ep.content['story']?.scenes?.length||0}} scenes drafted. Each scene is saved separately.</small>
            }@else{
              @if(stage()==='story'&&ep.brief.storyMode==='full-manuscript'&&ep.content['story']){
                <small>{{manuscriptProgress()}} / {{ep.content['story'].scenes.length}} complete story passages saved.</small>
                <button class="primary" (click)="generate(true)" [disabled]="busy()||dirty()||manuscriptProgress()===ep.content['story'].scenes.length">Write remaining story passages</button>
                <button class="secondary" [disabled]="busy()||dirty()" (click)="generate(false)">Regenerate outline and story</button>
              }@else{<button class="primary" (click)="generate(false)" [disabled]="busy()||dirty()">{{selectedStep().action}} with AI</button>}
            }
            @if(draft()===null){<button class="secondary" [disabled]="busy()" (click)="blank()">Enter manually</button>}
          }@else{
            <div class="notice">Approved. Changing this step requires reviewing its dependent steps again.</div>
            <button class="secondary" [disabled]="busy()" (click)="editApproved()">Edit approved step</button>
          }
        }
        @if(draft()!==null){
          @if(stage()==='screenplay'||stage()==='shots'){
            <details><summary>Reference IDs from the approved bibles</summary><div class="ids">@for(c of ep.content['characters']||[];track c.id){<span>{{c.id}} · {{c.name}}</span>}@for(e of ep.content['environments']||[];track e.id){<span>{{e.id}} · {{e.name}}</span>}</div></details>
          }
          @if(stage()==='story'&&draft()?.scenes?.[0]?.manuscript){<details class="advanced" open><summary>Read complete manuscript · {{manuscriptWords()}} spoken words</summary>
            @for(scene of draft().scenes;track scene.id){<h3>{{scene.title}} · {{scene.durationSeconds}}s</h3>@for(part of scene.manuscript||[];track $index){<p><strong>{{part.speaker==='narrator'?'Narrator':part.speaker}}:</strong> {{part.text}}</p>}}
          </details><p>Edit story passages and asset notes below. The screenplay will preserve the approved spoken lines.</p>
          <details class="advanced"><summary>Complete visual asset inventory</summary>
            @for(kind of ['characters','locations','objects','entities'];track kind){<h3>{{kind==='entities'?'Supernatural elements':kind}}</h3>
              @for(asset of inventory(kind);track asset.name){<p><strong>{{asset.name}}</strong> — {{asset.description}}</p>}@empty{<p>None identified.</p>}
            }</details>}
          <episode-editor [field]="stage()==='shots'?'shotGroups':stage()" [value]="draft()" [readonly]="busy()||!!ep.handoffScriptId||(ep.approvedStages.includes(stage())&&!editingApproved())" (changed)="dirty.set(true)"/>
          @if(!ep.handoffScriptId){
            @if(!ep.approvedStages.includes(stage())&&(stage()==='story'||stage()==='screenplay'||stage()==='shots')){<div class="notice">{{reviewInstruction()}}</div>}
            <div class="actions"><button class="secondary" (click)="save()" [disabled]="busy()||!dirty()">Save changes</button>
              @if(!ep.approvedStages.includes(stage())){<button class="primary" (click)="approve()" [disabled]="busy()||dirty()||stageBlocked()">Approve and continue</button>}
              @if(dirty()){<button class="secondary" (click)="select(stage(),true)" [disabled]="busy()">Discard unsaved changes</button>}
            </div>
          }
        }
        @if(!ep.handoffScriptId){
        <details class="advanced"><summary>Import structured story or stage data (advanced)</summary><p>Paste a JSON stage from a previous project or another writing tool. Review before approving.</p><textarea rows="5" [(ngModel)]="importText" placeholder="Paste valid JSON"></textarea><button class="secondary" (click)="importDraft()" [disabled]="busy()||!importText.trim()||ep.approvedStages.includes(stage())&&!editingApproved()">Load into editor</button></details>
        }
        @if((stage()==='characters'||stage()==='environments')&&ep.content[stage()]){
          <h3>Visual reference images</h3>@if(ep.brief.visualMode!=='layered-2d'){<p>For recurring characters, create and approve a dual-reference character sheet in <a [routerLink]="['/channels',context.selectedChannelId(),'characters']">Character Studio</a>, then link it below. Alternatively, generate or upload one reference for each character or location and approve it. References guide fresh compositions for single-character and empty-location shots; they are not meant to be copied as the shot itself. For group shots, import an approved picture in Media. Choose a local Hindi voice for each character.</p>}
          @if(stage()==='characters'&&!ep.handoffScriptId){<div class="actions"><button class="secondary" [disabled]="busy()||dirty()" (click)="loadLibrary()">Refresh approved characters</button></div>}
          @if(ep.brief.visualMode==='layered-2d'){<p>Characters: colored 2D graphic-novel style, single full-body subject guided by OpenPose. If generation setup is blocked, check Models &amp; Providers and run scripts/setup-layered-2d.ps1. A cropped photograph cannot be repaired by removing its background; regenerate instead. Review artwork and cutout before approval. Locations use the same illustration model.</p>}<div class="references">@for(item of ep.content[stage()];track item.id){
            <article [id]="'episode-reference-'+refKey(item.id)"><h4>{{item.name}} <small>{{item.id}}</small></h4>
              @if(characterIssue(item.id);as issue){<div class="error">{{issue.message}} Use Remove mistaken cast entries above, or edit the character bible and save.</div>}
              @if(stage()==='characters'&&ep.references[refKey(item.id)]?.libraryVersionId){<span class="good">Linked approved character</span>}
              @if(stage()==='characters'&&!ep.handoffScriptId&&!characterIssue(item.id)&&library().length){<label>Reuse approved character<select [ngModel]="libraryChoice[item.id]||''" (ngModelChange)="libraryChoice[item.id]=$event" [disabled]="busy()||dirty()"><option value="">Choose a character revision</option>@for(option of library();track option.id){<option [value]="option.id">{{option.label}}</option>}</select></label><button class="secondary" [disabled]="busy()||dirty()||!libraryChoice[item.id]" (click)="useLibrary(item.id)">Link character</button>}
              @if(stage()==='environments'&&!ep.handoffScriptId){<label>Reuse a reviewed background / prop setting<select [ngModel]="environmentChoice[item.id]||''" (ngModelChange)="environmentChoice[item.id]=$event" [disabled]="busy()||dirty()"><option value="">Choose a compatible background</option>@for(option of environments();track option.projectId+option.key){<option [value]="option.projectId+'|'+option.key">{{option.name}} · {{option.title}} {{option.props.length?'· '+option.props.join(', '):''}}</option>}</select></label><button class="secondary" [disabled]="busy()||dirty()||!environmentChoice[item.id]" (click)="reuseEnvironment(item.id)">Copy for review</button>}
              @if(ep.references[refKey(item.id)];as ref){<img [class.cutout-preview]="stage()==='characters'&&ep.brief.visualMode==='layered-2d'" [src]="fileUrl(refKey(item.id),ep.revision)" crossorigin="use-credentials" alt="Reference for {{item.name}}"><span [class.good]="ref.approved">{{ref.approved?'Approved reference':'Needs review'}}</span><a class="image-link" [href]="fileUrl(refKey(item.id),ep.revision)" target="_blank" rel="noopener">Open full image</a>@if(ref.generation;as gen){<small>Model: {{gen.checkpoint}} @if(gen.poseGuided){· Full-body pose guided} @if(gen.workflow){· {{gen.workflow}}}</small>}@if(ref.cutoutIssue){<p class="notice">{{ref.cutoutIssue}}</p>}}
              @else{<div class="placeholder">No reference yet</div>}
              @if(!ep.handoffScriptId&&!characterIssue(item.id)){
                <div class="actions"><button class="secondary" (click)="generateReference(refKey(item.id))" [disabled]="busy()||dirty()">Generate image</button><label class="upload">Upload image<input type="file" accept="image/png,image/jpeg" [disabled]="busy()||dirty()" (change)="uploadReference(refKey(item.id),$event)"></label></div>
                @if(stage()==='characters'&&ep.brief.visualMode==='layered-2d'&&ep.references[refKey(item.id)]&&!ep.references[refKey(item.id)].approved&&!ep.references[refKey(item.id)].libraryVersionId){<button class="secondary" [disabled]="busy()||dirty()" (click)="prepareCutout(refKey(item.id))">Prepare cutout</button>}
                @if(ep.references[refKey(item.id)]){<button class="primary" [disabled]="busy()||dirty()||(!ep.references[refKey(item.id)].approved&&!!ep.references[refKey(item.id)].cutoutIssue)" (click)="reviewReference(refKey(item.id),!ep.references[refKey(item.id)].approved)">{{ep.references[refKey(item.id)].approved?'Revoke approval':'Approve reference'}}</button>}
              }
              @if(stage()==='characters'&&ep.brief.visualMode==='layered-2d'&&!characterIssue(item.id)){
                <details><summary>Extra expressions & poses</summary>
                <small>Optional. Choose a variant on a storyboard character layer (blink uses a matching eyes-closed base sprite) to require it before production. For mouth animation, upload a matching open-mouth version of the base sprite with identical pose and framing.</small>
                @for(view of spriteViews;track view){
                  <div class="sprite-view" [id]="'episode-reference-character:'+item.id+':'+view">
                    <strong>{{view}}</strong>
                    @if(ep.references['character:'+item.id+':'+view];as variant){<img class="cutout-preview" [src]="fileUrl('character:'+item.id+':'+view,ep.revision)" crossorigin="use-credentials" alt="{{item.name}} {{view}} sprite"><small>{{variant.approved?'Approved':'Needs review'}}</small>@if(variant.generation;as gen){<small>Model: {{gen.checkpoint}} @if(gen.poseGuided){· Full-body pose guided}</small>}@if(variant.cutoutIssue){<p class="notice">{{variant.cutoutIssue}}</p>}}
                    @if(!ep.handoffScriptId){
                     <button class="secondary" [disabled]="busy()||dirty()||!ep.references[refKey(item.id)]?.approved" (click)="generateReference('character:'+item.id+':'+view)">Generate {{view}}</button>
                     <label class="upload">Upload cutout<input type="file" accept="image/png,image/jpeg" [disabled]="busy()||dirty()" (change)="uploadReference('character:'+item.id+':'+view,$event)"></label>
                     @if(ep.references['character:'+item.id+':'+view]&&!ep.references['character:'+item.id+':'+view].approved){<button class="secondary" [disabled]="busy()||dirty()" (click)="prepareCutout('character:'+item.id+':'+view)">Prepare cutout</button>}
                     @if(ep.references['character:'+item.id+':'+view];as variant){<button class="primary" [disabled]="busy()||dirty()||(!variant.approved&&!!variant.cutoutIssue)" (click)="reviewReference('character:'+item.id+':'+view,!variant.approved)">{{variant.approved?'Revoke':'Approve variant'}}</button>}
                    }
                  </div>
                }
                </details>
              }
            </article>
          }</div>
        }
      </section></div>
      @if(!ep.handoffScriptId){
        <section class="panel completion"><h2>Production readiness</h2>
          <div class="readiness-summary">
            <span [class.good]="readiness().stagesComplete">{{ep.approvedStages.length}} / 5 creative steps approved</span>
            <span [class.good]="readiness().references.length>0&&!readiness().missing.length">{{readiness().approvedCount}} / {{readiness().references.length}} required visual references approved</span>
          </div>
          @if(!readiness().stagesComplete){<p>Complete and approve the five creative steps first. Reference requirements are based on the storyboard and may change until it is approved.</p>}
          @if(readiness().missing.length){
            <h3>Reference images to review</h3>
            <p>These images are used in your storyboard. Generate or upload any missing images, then approve each reference. This does not change your approved story or screenplay.</p>
            <div class="readiness-list">
              @for(ref of readiness().missing;track ref.key){
                <div class="readiness-row">
                  <div><strong>{{ref.name}}</strong><small>{{ref.kind==='environment'?'Location':'Character'}} · {{ref.id}}</small></div>
                  <span class="reference-status">{{ref.status==='missing'?'No image yet':'Needs approval'}}</span>
                  <button class="secondary" [disabled]="busy()||dirty()||!accessible(ref.stage)" (click)="goToReference(ref)">{{ref.status==='missing'?'Add image':'Review image'}}</button>
                </div>
              }
            </div>
          }@else if(readiness().canHandoff){<p class="good" role="status">All required references and creative steps are approved. You can send the episode to production.</p>}
          @if(hasBlockers()){<p class="error">A creative quality check is blocked. Return to the affected step and fix it before production.</p>}<button class="primary" [disabled]="busy()||dirty()||!readiness().canHandoff||hasBlockers()" (click)="handoff()">Send approved episode to production</button>
        </section>
      }
    }
  }@else if(!error()){<div class="panel">Loading episode workspace…</div>}
</div>
`,styles:[`
.references img.cutout-preview{object-fit:contain;aspect-ratio:2/3;background:repeating-conic-gradient(#e2e8f0 0% 25%,#fff 0% 50%) 0 0/20px 20px}.image-link{font-size:12px;color:#5146be}
.entry-options{display:flex;gap:8px;margin:16px 0;flex-wrap:wrap}.story-drop{padding:18px;border:2px dashed #9ca8cc;border-radius:12px;background:#f8f9ff}.story-drop input{background:white}.import-heading{display:flex;align-items:start;justify-content:space-between;gap:12px;flex-wrap:wrap}.import-status{margin:12px 0}.import-json{white-space:pre-wrap;max-height:300px;overflow:auto;background:#f3f5f9;padding:12px;border-radius:8px}.check{display:flex;align-items:center}.check input{width:auto}.episode{max-width:1440px;margin:0 auto;padding:24px 32px 40px;color:#172039}.back{color:#5348bd;font-size:13px;text-decoration:none}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:14px 0 20px}h1{font-size:29px;margin:0 0 6px}h2{font-size:21px;margin:0 0 10px}h3{font-size:17px;margin-top:24px}.review-panel{border:1px solid #e2e8f0;border-radius:10px;padding:12px}.review-panel h3{margin:0 0 10px}h4{margin:0 0 8px}.project-title{margin:16px 0;color:#334155}p,small{color:#64748b;line-height:1.5}p{margin:0 0 14px}.panel,.progress,nav{background:white;border:1px solid #e0e6ef;border-radius:14px;padding:20px}.brief{max-width:740px;display:grid;gap:14px}.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}label{display:grid;gap:6px;font-size:13px;font-weight:600;color:#354256}input,textarea,select{box-sizing:border-box;width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;color:#172039;background:#fff}textarea{resize:vertical}button,.link{font:inherit;font-size:13px;font-weight:650;padding:10px 15px;border-radius:8px;cursor:pointer;text-decoration:none;display:inline-block}.primary{background:#6156d9;color:white;border:1px solid #6156d9}.secondary{background:#fff;color:#45536b;border:1px solid #d1dae6}.primary:disabled,.secondary:disabled,nav button:disabled{opacity:.48;cursor:not-allowed}.workspace{display:grid;grid-template-columns:245px minmax(0,1fr);gap:16px;margin-top:16px;align-items:start}nav{position:sticky;top:12px;padding:10px;display:grid;gap:6px}nav button{border:1px solid transparent;background:#fff;display:flex;align-items:center;text-align:left;gap:10px;color:#172039;padding:12px}nav button.active{background:#f0edff;border-color:#bfb7ff}nav button small,nav .next small{display:block;font-size:11px}.number{width:26px;height:26px;flex:0 0 26px;border-radius:50%;background:#ede9fe;color:#5146be;display:grid;place-items:center}.next{padding:12px;border-top:1px solid #e2e8f0}.progress{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.progress progress{flex:1;min-width:140px;accent-color:#6156d9;height:13px}.step{display:grid;gap:12px}.actions{display:flex;gap:8px;flex-wrap:wrap}.error,.notice{padding:12px 14px;border-radius:9px;margin-bottom:12px;font-size:14px;white-space:pre-wrap}.error{background:#fff1f2;color:#991b1b;border:1px solid #fecdd3}.notice{background:#eef2ff;color:#3730a3}.success{border-color:#a7e7c2;background:#f0fdf4}.references{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:12px}.references article{border:1px solid #e2e8f0;border-radius:10px;padding:12px;display:grid;gap:8px}.references img,.placeholder{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:#e2e8f0}.placeholder{display:grid;place-items:center;color:#64748b}.good{color:#157347}.upload{display:block;font-size:12px;cursor:pointer;color:#5146be}.upload input{padding:4px;font-size:12px;max-width:180px}.ids{display:flex;flex-wrap:wrap;gap:7px}.ids span{background:#f0f2f7;border-radius:6px;padding:5px 7px;font-size:12px}.advanced{border-top:1px solid #e2e8f0;padding-top:14px}.advanced summary,summary{cursor:pointer;color:#45536b;font-weight:600}.completion{margin-top:16px}.readiness-summary{display:flex;flex-wrap:wrap;gap:12px;font-size:13px;font-weight:600;margin:0 0 14px}.readiness-list{display:grid;gap:8px;margin-bottom:16px}.readiness-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px}.readiness-row>div{flex:1;min-width:160px}.readiness-row small{display:block}.reference-status{color:#a16207;font-size:12px;font-weight:600}.references article{scroll-margin-top:24px}.sprite-view{border-top:1px solid #e2e8f0;display:grid;gap:6px;padding:10px 0}.link{margin:4px 6px 4px 0}@media(max-width:850px){.episode{padding:16px}.workspace{grid-template-columns:1fr}nav{position:static;display:flex;overflow:auto}nav button{min-width:155px}.next{display:none}.two{grid-template-columns:1fr}header{align-items:start}h1{font-size:23px}}
`]})
export class EpisodePageComponent{
  readonly context=inject(ChannelContextService);private readonly projectContext=inject(VideoProjectContextService);
  private readonly http=inject(HttpClient);private readonly route=inject(ActivatedRoute);
  private readonly params=toSignal(this.route.queryParamMap,{initialValue:this.route.snapshot.queryParamMap});
  readonly projectId=computed(()=>this.params().get('projectId')??'');
  readonly importRun=signal<ImportRun|null>(null);
  readonly importPreview=signal<ImportPreview|null>(null);
  readonly importActive=computed(()=>['QUEUED','RUNNING'].includes(this.importRun()?.status??''));
  entryMode:'import'|'ai'='import';importMode:'automatic'|'guided'='automatic'; speakerLabels=false;importManuscript='';
  private readonly destroyRef=inject(DestroyRef);
  readonly project=signal<Project|null>(null);readonly plan=signal<Plan|null>(null);readonly stage=signal<Stage>('story');
  readonly draft=signal<any>(null);readonly dirty=signal(false);readonly editingApproved=signal(false);
  readonly error=signal('');readonly message=signal('');readonly busy=signal(false);readonly steps=stages;
  readonly spriteViews=['fear','anger','profile','back','seated','speaking','blink'];
  readonly selectedStep=computed(()=>stages.find(s=>s.id===this.stage())!);
  readonly readiness=computed(()=>episodeHandoffReadiness(this.plan()));
  readonly stageIssues=computed(()=>(this.plan()?.creativeIssues??[]).filter(i=>i.stage===this.stage()));
  stepHasBlocker(stage:Stage){return (this.plan()?.creativeIssues??[]).some(i=>i.stage===stage&&i.severity==='blocker');}
  characterIssue(id:string){return this.stage()==='characters'?this.stageIssues().find(i=>i.location===id&&i.severity==='blocker'):undefined;}
  readonly invalidCastIds=computed(()=>(this.plan()?.content['characters']??[]).filter((c:any)=>(this.plan()?.creativeIssues??[]).some(i=>i.stage==='characters'&&i.location===c.id&&i.severity==='blocker')).map((c:any)=>c.id as string));
  readonly stageBlocked=computed(()=>this.stageIssues().some(i=>i.severity==='blocker'));
  readonly hasBlockers=computed(()=>(this.plan()?.creativeIssues??[]).some(i=>i.severity==='blocker'));
  isHindi(){return /^hi(?:[-_]|$)|^hindi$/i.test(this.project()?.language??'')}
  inventory(kind:string):{name:string;description:string}[]{const entries=(this.draft()?.scenes??[]).flatMap((s:any)=>s.assets?.[kind]??[]) as {name:string;description:string}[];return [...new Map(entries.map(e=>[e.name.normalize('NFC').trim().toLowerCase(),e])).values()]}
  manuscriptProgress(){return (this.plan()?.content['story']?.scenes??[]).filter((s:any)=>s.manuscript?.length&&s.assets).length}
  manuscriptWords(){return (this.draft()?.scenes??[]).flatMap((s:any)=>s.manuscript??[]).reduce((n:number,p:any)=>n+String(p.text).trim().split(/\s+/u).filter(Boolean).length,0)}
  reviewInstruction(){return this.stage()==='story'?'Read the complete story. Confirm the opening, cause and effect, distinct events, ending and understandable language.':this.stage()==='screenplay'?'Read every scene aloud: natural Hindi, clear meaning, appropriate pacing and coherent dialogue.':'Review every shot: a specific visual action, varied framing, correct cast, continuity and feasible local animation.'}
  startPilot(){if(!this.project()||this.plan()||!this.isHindi())return;void this.action('Loading the 45-second cinematic test pilot…',()=>this.post('/pilot',{visualMode:this.brief.visualMode,...(this.brief.voice?{voice:this.brief.voice}:{})}),plan=>this.apply(plan));}
  direction='';sceneId='';importText='';private generation=0;readonly environments=signal<{projectId:string;key:string;name:string;title:string;props:string[]}[]>([]);environmentChoice:Record<string,string>={};readonly library=signal<{id:string;label:string}[]>([]);libraryChoice:Record<string,string>={};
  brief:{premise:string;genre:string;durationSeconds:number;style:string;storyMode:'outline'|'full-manuscript';visualMode:'cinematic'|'layered-2d';voice?:StudioVoice}={storyMode:'full-manuscript',visualMode:'cinematic',premise:'',genre:'Psychological horror',durationSeconds:60,style:'Cinematic Indian atmosphere, realistic illustrated characters, natural lighting, no text'};
  changeVisualMode(){this.brief.style=this.brief.visualMode==='layered-2d'?'Colored 2D graphic-novel animation, bold clean outlines, expressive faces, cel shading, detailed painted backgrounds, cinematic lighting, no text':'Cinematic Indian atmosphere, realistic illustrated characters, natural lighting, no text'}
  constructor(){effect(()=>{const channel=this.context.selectedChannelId(),id=this.projectId();const token=++this.generation;this.project.set(null);this.plan.set(null);this.importRun.set(null);this.importPreview.set(null);this.importManuscript='';this.entryMode='import';this.library.set([]);this.libraryChoice={};this.environments.set([]);this.environmentChoice={};this.error.set('');this.message.set('');this.busy.set(false);if(channel&&id)void this.load(token)});const timer=setInterval(()=>void this.pollImport(),3500);this.destroyRef.onDestroy(()=>clearInterval(timer))}
  private url(){return 'http://localhost:3000/api/v1/channels/'+this.context.selectedChannelId()+'/video-projects/'+this.projectId()+'/episode'}
  private async load(token=this.generation){
    try{const [p,run]=await Promise.all([firstValueFrom(this.http.get<Project>(this.url(),{withCredentials:true})),firstValueFrom(this.http.get<ImportRun|null>(this.url()+'/import',{withCredentials:true}))]);if(token!==this.generation)return;
      this.importRun.set(run);
      this.project.set(p);this.plan.set(p.plan);this.projectContext.select(this.context.selectedChannelId()!,p.projectId,p.title);
      this.brief.visualMode=p.studioDefaults?.visualMode??'layered-2d';this.brief.voice=p.studioDefaults?.voice;this.changeVisualMode();this.brief.premise=p.ideaPremise||p.title;this.brief.storyMode='full-manuscript';this.brief.durationSeconds=p.targetDuration||60;this.select(stages.find(s=>!p.plan?.approvedStages.includes(s.id))?.id??'shots',true);
    }catch(e){if(token===this.generation)this.error.set(this.err(e))}
  }
  reload(){if(this.dirty()&&!window.confirm('Discard unsaved changes and refresh?'))return;void this.load()}
  accessible(s:Stage){return stages.slice(0,stages.findIndex(x=>x.id===s)).every(x=>this.plan()?.approvedStages.includes(x.id))}
  select(s:Stage,force=false){if(!force&&this.dirty()&&!window.confirm('Discard unsaved edits?'))return;
    this.stage.set(s);this.draft.set(this.plan()?.content[s]===undefined?null:structuredClone(this.plan()!.content[s]));this.dirty.set(false);this.editingApproved.set(false);this.importText='';
    this.sceneId=this.plan()?.content['story']?.scenes?.[0]?.id??'';if(s==='characters')void this.loadLibrary();if(s==='environments')void this.loadEnvironments();
  }
  private err(e:unknown){const x=e as HttpErrorResponse;return Array.isArray(x.error?.message)?x.error.message.join('; '):x.error?.message||x.message||'Request failed. Please retry.'}
  private async action<T>(label:string,fn:()=>Promise<T>,onDone:(result:T)=>void){if(this.busy())return;const token=this.generation;this.busy.set(true);this.error.set('');this.message.set(label);
    try{const response=await fn();if(token===this.generation){onDone(response);this.message.set('Saved.')}}catch(e){if(token===this.generation){this.error.set(this.err(e));this.message.set('')}}finally{if(token===this.generation)this.busy.set(false)}}
  private post<T=Plan>(suffix:string,body:unknown){return firstValueFrom(this.http.post<T>(this.url()+suffix,body,{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}))}
  private apply(p:Plan){this.plan.set(p);this.select(this.stage(),true)}
  importStatusLabel(status:string){return ({QUEUED:'Queued',RUNNING:'Working',WAITING_REVIEW:'Review needed',FAILED:'Needs attention',INTERRUPTED:'Worker interrupted',PAUSED:'Paused',COMPLETED:'Handed off'} as Record<string,string>)[status]??status}
  importWords(){return this.importManuscript.trim().split(/\s+/u).filter(Boolean).length}
  importDuration(){const seconds=Math.round(this.importWords()/1.7);return Math.floor(seconds/60)+'m '+seconds%60+'s estimated'}
  packageStages(p:ImportPreview){return Object.keys(p.package??{}).join(', ')}
  packageSummary(p:ImportPreview){return JSON.stringify(p.package,null,2)}
  previewImport(event:Event){const files=Array.from((event.target as HTMLInputElement).files??[]);if(!files.length)return;
    this.importPreview.set(null);this.importManuscript='';
    const body=new FormData();for(const file of files)body.append('files',file);
    void this.action('Extracting your uploaded documents…',()=>this.post<ImportPreview>('/import/preview',body),preview=>{this.importPreview.set(preview);this.importManuscript=preview.text??''})
  }
  startImport(){const preview=this.importPreview();if(!preview)return;
    const {ocr:_,...source}=preview; if(source.format==='manuscript')source.text=this.importManuscript;
    if(!window.confirm('Use the displayed original manuscript or package and start background preparation? Generated visuals will still require review.'))return;
    void this.action('Starting persistent preparation…',()=>this.post<ImportRun>('/import/start',{source,options:{genre:this.brief.genre,style:this.brief.style,visualMode:this.brief.visualMode,mode:this.importMode,speakerLabels:this.speakerLabels}}),run=>{this.importRun.set(run);void this.load()})
  }
  pauseImport(){void this.action('Requesting a pause…',()=>this.post<ImportRun>('/import/pause',{}),run=>{this.importRun.set(run);if(!this.importActive())void this.load()})}
  resumeImport(){if(this.dirty())return;const interrupted=this.importRun()?.status==='INTERRUPTED';
    if(interrupted&&!window.confirm('Confirm the previous worker and GPU provider jobs have stopped. Check AI Models → GPU reservation first.'))return;
    void this.action('Resuming preparation…',()=>this.post<ImportRun>('/import/resume',{confirmedStopped:interrupted}),run=>this.importRun.set(run))
  }
  private async pollImport(){if(!this.importActive()||this.busy())return;const token=this.generation;
    try{const run=await firstValueFrom(this.http.get<ImportRun|null>(this.url()+'/import',{withCredentials:true}));if(token!==this.generation)return;this.importRun.set(run);if(!this.importActive())void this.load(token)}
    catch(e){if(token===this.generation)this.error.set(this.err(e))}
  }
  start(){const p=this.project();if(!p)return;void this.action('Starting episode…',()=>this.post('',{...this.brief,language:p.language,aspectRatio:p.aspectRatio}),plan=>this.apply(plan))}
  blank(){this.draft.set(this.stage()==='story'?{title:this.project()?.title||'',logline:'',treatment:'',ending:'',rules:[],clues:[],scenes:[]}:[]);this.dirty.set(true)}
  importDraft(){try{this.draft.set(JSON.parse(this.importText));this.dirty.set(true);this.error.set('')}catch{this.error.set('Invalid JSON. Check the imported content.')}}
  removeInvalidCast(){const p=this.plan(),ids=this.invalidCastIds();if(!p||!ids.length||this.dirty()||this.importActive()||p.handoffScriptId)return;const cast=p.content['characters']??[];
    const names=cast.filter((c:any)=>ids.includes(c.id)).map((c:any)=>c.name).join(', ');
    if(!window.confirm('Remove '+names+' from the cast? Your original story and unchanged character references are preserved. Locations, screenplay and storyboard drafts and their approvals will need to be regenerated/reviewed.'))return;
    void this.action('Correcting the cast…',()=>this.post('/stages/characters/save',{revision:p.revision,data:cast.filter((c:any)=>!ids.includes(c.id)),resetLater:true}),v=>this.apply(v));
  }
  editApproved(){if(window.confirm('Changing this approved step removes its dependent drafts and approvals. Continue?')){this.editingApproved.set(true);this.dirty.set(true)}}
  private hasDependentDrafts(stage:Stage){const p=this.plan();return stages.slice(stages.findIndex(s=>s.id===stage)+1).some(s=>p?.content[s.id]!==undefined)}
  save(){const p=this.plan();if(!p)return;if(!this.editingApproved()&&this.hasDependentDrafts(this.stage())&&!window.confirm('Saving changes to this step removes the dependent drafts, including any preloaded pilot steps. Continue?'))return;void this.action('Saving your edits…',()=>this.post('/stages/'+this.stage()+'/save',{revision:p.revision,data:this.draft(),resetLater:this.editingApproved()}),v=>this.apply(v))}
  approve(){const p=this.plan();if(!p||this.stageBlocked())return;if(['story','screenplay','shots'].includes(this.stage())&&!window.confirm(this.reviewInstruction()+' Confirm you have reviewed the entire step?'))return;void this.action('Approving this step…',()=>this.post('/stages/'+this.stage()+'/approve',{revision:p.revision}),v=>{this.plan.set(v);this.select(stages.find(s=>!v.approvedStages.includes(s.id))?.id??this.stage(),true)})}
  generate(all:boolean){
    const p=this.plan();if(!p)return;const stage=this.stage(),token=this.generation;
    if((this.hasDependentDrafts(stage)||(stage==='story'&&!all&&this.manuscriptProgress()>0))&&!window.confirm('Regenerating this step removes its dependent drafts or previously written passages. Continue?'))return;
    const sceneIds=(stage==='screenplay'||stage==='shots')?(all?(p.content['story']?.scenes||[]).filter((s:any)=>!(p.content[stage]||[]).some((v:any)=>v.sceneId===s.id)).map((s:any)=>s.id):[this.sceneId]):[undefined];
    void this.action('Generating a draft with the configured local AI model…',async()=>{
      let current=p;
      if(stage==='story'&&p.brief.storyMode==='full-manuscript'){
        if(!all||!p.content['story']){
          this.message.set('Developing the foundation, clues and ordered plot. The outline is saved before writing passages.');
          current=await this.post('/stages/story/generate',{revision:current.revision,instructions:this.direction});
          if(token!==this.generation)return current;this.apply(current);
        }
        const scenes=current.content['story']?.scenes??[];
        for(const scene of scenes.filter((s:any)=>!s.manuscript?.length||!s.assets)){
          if(token!==this.generation)return current;
          this.message.set('Writing full story passage '+scene.id+' · '+scene.title+'. Completed passages are saved.');
          current=await this.post('/stages/story/generate',{revision:current.revision,sceneId:scene.id,instructions:this.direction});
          if(token===this.generation)this.apply(current);
        }
        return current;
      }
      for(const id of sceneIds){
        if(token!==this.generation)return current;
        this.message.set(id?(stage==='shots'?'Planning '+id+' in small shot groups. Only the complete scene is saved.':'Generating '+id+'… Completed work is saved.'):stage==='story'?'Generating story foundation and ordered plot in small groups.':'Generating draft…');
        current=await this.post('/stages/'+stage+'/generate',{revision:current.revision,sceneId:id,instructions:this.direction});if(token===this.generation)this.apply(current);
      }return current;
    },v=>this.apply(v));
  }
  async loadEnvironments(){const token=this.generation;try{const data=await firstValueFrom(this.http.get<ReturnType<typeof this.environments>>(this.url()+'/library/environments',{withCredentials:true}));if(token===this.generation)this.environments.set(data)}catch(e){if(token===this.generation)this.error.set(this.err(e))}}
  reuseEnvironment(id:string){const p=this.plan(),choice=this.environmentChoice[id];if(!p||!choice||this.dirty())return;const [sourceProjectId,sourceKey]=choice.split('|');if(p.references['environment:'+id]&&!window.confirm('Replace this reference with a copy requiring fresh review?'))return;void this.action('Copying reviewed background…',()=>this.post('/references/'+encodeURIComponent('environment:'+id)+'/reuse',{revision:p.revision,sourceProjectId,sourceKey}),v=>this.apply(v))}
  async loadLibrary(){const token=this.generation,ch=this.context.selectedChannelId();if(!ch)return;try{const data=await firstValueFrom(this.http.get<any[]>('http://localhost:3000/api/v1/channels/'+ch+'/characters',{withCredentials:true}));if(token!==this.generation)return;this.library.set(data.flatMap(c=>c.versions.filter((v:any)=>v.approved&&(this.plan()?.brief.visualMode==='layered-2d'?v.assets.some((a:any)=>a.kind==='reference'&&a.metadata?.visualMode==='layered-2d'):v.assets.some((a:any)=>a.kind==='sheet')&&v.assets.filter((a:any)=>['three-quarter','profile','back','fear','anger','pose'].includes(a.kind)&&a.metadata?.review==='APPROVED'&&a.metadata?.sourceWardrobeId===v.assets.find((r:any)=>r.kind==='front')?.id&&!!a.metadata?.sourceWardrobeId).length===6)).map((v:any)=>({id:v.id,label:c.name+' · v'+v.version}))));}catch(e){if(token===this.generation)this.error.set(this.err(e))}}
  useLibrary(id:string){const p=this.plan(),versionId=this.libraryChoice[id];if(!p||!versionId||this.dirty())return;const resetLater=p.approvedStages.includes('characters');if((resetLater||this.hasDependentDrafts('characters'))&&!window.confirm('Linking a character changes the cast and removes later drafts and approvals, including preloaded pilot steps. Upload a matching reference image instead to preserve the pilot. Continue?'))return;void this.action('Linking the approved sheet…',()=>this.post('/characters/use-library',{revision:p.revision,characterId:id,versionId,resetLater}),v=>this.apply(v))}
  refKey(id:string){return (this.stage()==='characters'?'character:':'environment:')+id}
  fileUrl(key:string,revision:number){return this.url()+'/references/'+encodeURIComponent(key)+'/file?v='+revision}
  generateReference(key:string){const p=this.plan();if(p)void this.action('Generating reference image. This may take several minutes…',()=>this.post('/references/'+encodeURIComponent(key)+'/generate',{revision:p.revision}),v=>this.apply(v))}
  prepareCutout(key:string){const p=this.plan();if(p&&!this.dirty())void this.action('Preparing transparent cutout locally (first AI use may download weights)…',()=>this.post('/references/'+encodeURIComponent(key)+'/prepare-cutout',{revision:p.revision}),v=>this.apply(v))}
  uploadReference(key:string,event:Event){const p=this.plan(),file=(event.target as HTMLInputElement).files?.[0];if(!p||!file)return;const body=new FormData();body.append('revision',String(p.revision));body.append('file',file);void this.action('Uploading reference…',()=>this.post('/references/'+encodeURIComponent(key)+'/upload',body),v=>this.apply(v))}
  reviewReference(key:string,approved:boolean){const p=this.plan();if(p)void this.action('Saving reference review…',()=>this.post('/references/'+encodeURIComponent(key)+'/review',{revision:p.revision,approved}),v=>this.apply(v))}
  goToReference(ref:RequiredEpisodeReference){if(this.busy()||this.dirty()||!this.accessible(ref.stage))return;this.select(ref.stage);this.error.set('');requestAnimationFrame(()=>document.getElementById('episode-reference-'+ref.key)?.scrollIntoView({behavior:'smooth',block:'center'}))}
  handoff(){const p=this.plan();if(!p||this.dirty()||!this.readiness().canHandoff||this.hasBlockers()||!window.confirm('Send this approved episode to production? The creative plan will be locked and editing can continue in the project workspace.'))return;
    void this.action('Preparing the production project…',()=>this.post<{scriptId:string}>('/handoff',{revision:p.revision}),()=>void this.load())}
}
