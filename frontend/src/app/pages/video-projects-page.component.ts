import {ResearchStrategyComponent,ResearchStrategy} from './research-strategy.component';
import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { forkJoin, finalize, interval } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
import { VideoProjectContextService } from '../video-project-context.service';

interface Idea { id: string; title: string }
interface CalendarEntry { id: string; title: string; ideaId: string | null; plannedDate: string }
interface Script { id: string; title: string; version: number; status: string; language?: string; productionMode?: 'NARRATED_STORY' | 'VISUAL_STORY'; content?: { summary?: string; qualityWarnings?:string[];qualityReview?:{decision:string} } }
interface Character { id: string; name: string; status: string }
interface Scene {timing?:{plannedSeconds:number;audioSeconds:number;effectiveSeconds:number;extensionSeconds:number;splitRequired:boolean;suggestedShotCount:number;message:string}; id: string; sceneNumber: number; title: string; narration: string; visualDescription: string; animationDirection?: string | null; durationSeconds: number; characterIds: string[]; imageApproved: boolean; voiceApproved: boolean; videoApproved: boolean; shotEngine?:string;camera?:string;atmosphere?:string;musicMood?:string;quality?:{kind:string;decision:string;issues:string[]}[] }
type JobStatus = 'QUEUE_PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
interface Job { id: string; status: JobStatus; progress: number; attempts: number; errorMessage: string | null }
type WorkflowMode = 'MANUAL' | 'HYBRID' | 'AUTOMATIC';
interface Workflow {
  id: string;
  mode: WorkflowMode;
  status: 'ACTIVE' | 'WAITING_APPROVAL' | 'WAITING_MANUAL' | 'WAITING_RENDER' | 'FAILED' | 'CANCELLED' | 'COMPLETED';
  currentStage: string;
  message: string | null;
  stages: Array<{ id: string; name: 'SCRIPT' | 'STORYBOARD' | 'MEDIA' | 'CLIPS' | 'RENDER' | 'FINAL_RENDER' | 'SEO'; status: JobStatus; progress: number; attempts: number; errorMessage: string | null; output?: { renderProjectId?: string } | null }>;
}
interface Project {
  researchStrategy?:ResearchStrategy|null;
  id: string;
  title: string;
  ideaId: string | null;
  calendarId: string | null;
  scriptId: string | null;
  productionMode?: 'NARRATED_STORY' | 'VISUAL_STORY';
  idea: Idea | null;
  script: Script | null;
}
interface ProjectDetail extends Project {
  episodePlan?: { handoffScriptId: string | null } | null;
  stage: 'SCRIPT' | 'SCRIPT_REVIEW' | 'STORYBOARD' | 'MEDIA_REVIEW' | 'RENDER';
  blocker: string | null;
  channel: { name: string; contentFormat: string | null };
  idea: (Idea & { description: string; rationale: string; keywords: Array<{ id: string; term: string }> }) | null;
  research: { sources: Array<{ id: string; title: string | null; snippet: string | null; verified: boolean }> } | null;
  calendar: { id: string; plannedDate: string; timezone: string } | null;
  scenes: Scene[];
  characters: Character[];
  missingCharacterReferences: number;
  mediaJobs: Array<Job & { sceneId: string | null; jobType: string }>;
  renders: Array<{ id: string; title: string; status: string; format: string; errorMessage: string | null; renderJobs: Job[] }>;
}
type WorkspaceTab = 'overview' | 'research' | 'script' | 'characters' | 'storyboard' | 'media' | 'timeline' | 'preview' | 'seo' | 'publishing';

@Component({
  standalone: true,
  imports: [FormsModule,ReactiveFormsModule, RouterLink,ResearchStrategyComponent],
  template: `
    <div class="page">
      <header><p>CHANNEL WORKSPACE</p><h1>Video Projects</h1></header>
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      @if (!context.selectedChannel()) {
        <div class="empty">Select a channel first.</div>
      } @else {
        <form [formGroup]="form" (ngSubmit)="create()">
          <label>Project title<input formControlName="title" maxlength="200"></label>
          <label>Production style<select formControlName="productionMode">
            <option value="VISUAL_STORY">Visual short (no narration)</option><option value="NARRATED_STORY">Narrated animation</option>
          </select></label>
          <label>Idea (optional)<select formControlName="ideaId">
            <option value="">No idea selected</option>
            @for (idea of ideas(); track idea.id) { <option [value]="idea.id">{{ idea.title }}</option> }
          </select></label>
          <label>Calendar entry (optional)<select formControlName="calendarId">
            <option value="">No calendar entry</option>
            @for (entry of calendar(); track entry.id) { <option [value]="entry.id">{{ entry.title }} · {{ entry.plannedDate.slice(0, 10) }}</option> }
          </select></label>
          <label>Existing script (optional)<select formControlName="scriptId">
            <option value="">Attach later</option>
            @for (script of scripts(); track script.id) { <option [value]="script.id">{{ script.title }} · v{{ script.version }}</option> }
          </select></label>
          <button [disabled]="form.invalid || busy()">Create video project</button>
        </form>

        <div class="layout">
          <section>
            <h2>Projects</h2>
            @for (project of projects(); track project.id) {
              <button class="project" type="button" (click)="select(project.id)">
                <strong>{{ project.title }}</strong>
                <small>{{ project.script?.title || 'No script attached' }}</small>
              </button>
            } @empty { <p>No video projects for this channel.</p> }
          </section>
          <section>
            @if (detail(); as project) {
              <div class="heading"><div><h2>{{ project.title }}</h2><small>{{ context.selectedChannel()?.name }} · {{ stageLabel(project.stage) }}</small></div>
                <div><button type="button" (click)="beginEdit(project)" [disabled]="busy()">Edit project</button>
                <button type="button" (click)="refresh()" [disabled]="busy()">Refresh</button></div></div>
              @if (editing()) {
                <form [formGroup]="editForm" (ngSubmit)="saveEdit()">
                  <label>Project title<input formControlName="title" maxlength="200"></label>
                  <label>Idea<select formControlName="ideaId">
                    <option value="">No idea selected</option>
                    @for (idea of ideas(); track idea.id) { <option [value]="idea.id">{{ idea.title }}</option> }
                  </select></label>
                  <label>Calendar entry<select formControlName="calendarId">
                    <option value="">No calendar entry</option>
                    @for (entry of calendar(); track entry.id) { <option [value]="entry.id">{{ entry.title }} · {{ entry.plannedDate.slice(0, 10) }}</option> }
                  </select></label>
                  <button [disabled]="editForm.invalid || busy()">Save project</button>
                  <button type="button" [disabled]="busy()" (click)="editing.set(false)">Cancel</button>
                </form>
                <p>The idea cannot be changed after an episode, script or workflow has been created. A calendar entry must match the selected idea.</p>
              }
              <p class="breadcrumbs"><a routerLink="/channels">Channels</a> › {{ project.channel.name }} › {{ project.title }} › {{ tabLabel() }}</p>
              <nav class="tabs" aria-label="Project workspace">
                @for (item of tabs; track item.id) {
                  <button type="button" [class.active]="tab() === item.id" [attr.aria-current]="tab() === item.id ? 'page' : null" (click)="tab.set(item.id)">{{ item.label }}</button>
                }
              </nav>
              @if (tab() === 'overview') {
              <p>Format: {{ project.channel.contentFormat || 'Not specified' }}</p>
              @if (project.idea) { <p>Idea: {{ project.idea.title }}</p><research-strategy [strategy]="project.researchStrategy"/> }
              @if (project.calendar) { <p>Planned: {{ project.calendar.plannedDate.slice(0, 10) }} ({{ project.calendar.timezone }})</p> }
              @if (project.blocker) { <p class="notice">{{ project.blocker }}</p> }
              @if (project.episodePlan || (!project.script && project.productionMode !== "VISUAL_STORY")) { <div class="notice"><h3>Guided cinematic episode</h3><p>Import a completed story document or create a new story with AI. Prepare characters, locations, screenplay and shots in the background, then review and render.</p><a [routerLink]="['/channels',context.selectedChannelId(),'episode']" [queryParams]="{projectId:project.id}">{{ project.episodePlan?.handoffScriptId ? "View approved episode plan" : project.episodePlan ? "Continue guided episode" : "Import story or start guided episode" }} →</a></div> }
              <h3>Production workflow</h3>
              <p class="notice">Visual shorts generate a moving storyboard and use the configured local video workflow or imported clips. Hybrid requires review; Automatic accepts technical validation and skips review gates.</p>
              @if (workflowError()) { <p class="error" role="alert">{{ workflowError() }}</p> }
              @if (!workflowLoaded() && !workflowError()) { <p>Loading workflow...</p> }
              @if (workflow(); as run) {
                <p>{{ workflowStatus(run.status) }} · {{ workflowStage(run.currentStage) }}</p>
                <p>{{ completedStages(run) }} of {{ run.stages.length }} started stages completed</p>
                @if (run.message) { <p>{{ run.message }}</p> }
                @for (step of run.stages; track step.id) {
                  <article><strong>{{ workflowStage(step.name) }}</strong>
                    <small>{{ jobLabel(step.status) }} · {{ step.progress }}% · Attempts: {{ step.attempts }}</small>
                    @if (step.errorMessage) { <p class="error">{{ step.errorMessage }}</p> }
                  </article>
                }
                @if (run.status === 'WAITING_MANUAL' && run.currentStage === 'FINAL_REVIEW') {
                  @if (renderId(run, 'RENDER'); as id) {
                    <video controls preload="metadata" crossorigin="use-credentials" [src]="renderUrl(id)"></video>
                    <a [routerLink]="['/channels',context.selectedChannelId(),'production']" [queryParams]="{ projectId: project.id }">Open Render Studio</a>
                  }
                  <button type="button" [disabled]="busy()" (click)="workflowAction('continue')">Approve preview and render final video</button>
                }
                @if (run.status === 'COMPLETED') {
                  @if (renderId(run, 'FINAL_RENDER'); as id) {
                    <video controls preload="metadata" crossorigin="use-credentials" [src]="renderUrl(id)"></video>
                    <a [href]="renderUrl(id)" target="_blank" rel="noopener">Open or save final MP4</a>
                    <a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:project.id}">SEO &amp; Publishing</a>
                  }
                }
                @if (run.status === 'WAITING_MANUAL' && run.currentStage !== 'FINAL_REVIEW'  && run.currentStage !== 'INPUT_CHANGED' && run.currentStage !== 'PUBLISHING_UNAVAILABLE') {
                  <button type="button" [disabled]="busy()" (click)="workflowAction('continue')">Start next stage</button>
                }
                @if (run.status === 'WAITING_APPROVAL') {
                  @if (run.currentStage === 'MEDIA_REVIEW') {
                    <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{ projectId: project.id }">Review media</a>
                  } @else {
                    <a [routerLink]="['/channels',context.selectedChannelId(),'approvals']" [queryParams]="{ projectId: project.id }">Review script</a>
                  }
                }
                @if (run.status === 'ACTIVE' || run.status === 'WAITING_APPROVAL' || run.status === 'WAITING_MANUAL') {
                  <button type="button" [disabled]="busy() || workflowRunning(run)" (click)="workflowAction('cancel')">Cancel workflow</button>
                  <small>Cancellation does not cancel media jobs already queued.</small>
                  @if (workflowRunning(run)) {
                    <p>Running stages cannot be cancelled here. Recovery requires independently stopping the original worker and provider.</p>
                    <label>After independently stopping the original worker and provider, type <strong>{{ recoveryConfirmation }}</strong>
                      <input [formControl]="recoveryText">
                    </label>
                    <button type="button" [disabled]="busy() || recoveryText.value !== recoveryConfirmation" (click)="workflowAction('recover-stopped')">Mark stopped stage failed</button>
                  }
                }
              }
              @if ((!project.episodePlan || project.episodePlan.handoffScriptId) && workflowLoaded() && (!workflow() || workflow()?.status === 'FAILED' || workflow()?.status === 'CANCELLED' || workflow()?.status === 'COMPLETED')) {
                <label>Workflow mode<select [formControl]="workflowMode">
                  <option value="MANUAL">Manual</option><option value="HYBRID">Hybrid</option><option value="AUTOMATIC">Automatic (skip quality review)</option>
                </select></label>
                <button type="button" [disabled]="busy()" (click)="startWorkflow()">Start workflow</button>
              }
              @if (project.stage === 'RENDER') {
                <p class="notice">Current assets are approved. Render Studio will verify the selected files and technical quality.</p>
              }
              @if (!project.script && !project.episodePlan) {
                <h3>Optional: import your own visual storyboard</h3>
                <p>Paste an original storyboard as JSON. Each shot needs a title, duration, visual description and motion direction. Then approve it and import clips.</p>
                <label>Visual storyboard JSON<textarea class="storyboard-json" rows="12" [formControl]="visualStoryboard"></textarea></label>
                <button type="button" [disabled]="busy() || !workflowLoaded() || (workflow() && workflow()?.status !== 'FAILED' && workflow()?.status !== 'CANCELLED')" (click)="importStoryboard()">Create visual story</button>
                <label>Or attach an existing script<select [formControl]="attachScript">
                  <option value="">Select a script</option>
                  @for (script of scripts(); track script.id) { <option [value]="script.id">{{ script.title }} · v{{ script.version }}</option> }
                </select></label>
                <button type="button" [disabled]="!attachScript.value || busy()" (click)="attach()">Attach script</button>
                <a [routerLink]="['/channels',context.selectedChannelId(),'studio']" [queryParams]="{ projectId: project.id }">Generate a script</a>
              } @else if (project.script) {
                <p>{{ project.script.productionMode === 'VISUAL_STORY' ? 'Visual storyboard' : 'Narrated script' }}: {{ project.script.title }} · v{{ project.script.version }} · {{ contentStatus(project.script.status) }}</p>
                <div class="actions">
                  <a [routerLink]="['/channels',context.selectedChannelId(),'studio']" [queryParams]="{ projectId: project.id, scriptId: project.script.id }">View script</a>
                  <a [routerLink]="['/channels',context.selectedChannelId(),'approvals']" [queryParams]="{ projectId: project.id }">Review script</a>
                  <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{ projectId: project.id }">Review media</a>
                  <a [routerLink]="['/channels',context.selectedChannelId(),'production']" [queryParams]="{ projectId: project.id }">Render studio</a>
                </div>
                @if (project.stage === 'STORYBOARD') {
                  <button type="button" [disabled]="busy()" (click)="breakdown(project.script.id)">Create scenes</button>
                }
                @for (scene of project.scenes; track scene.id) {
                  <article>
                    <strong>{{ scene.sceneNumber }}. {{ scene.title }}</strong>
                    @if (project.script.productionMode === 'VISUAL_STORY') {
                      <small>Clip: {{ scene.videoApproved ? 'Approved' : 'Import / review required' }} · {{ scene.durationSeconds }}s</small>
                      <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{ projectId: project.id }">Import or review clip</a>
                      @if (project.scriptId && project.stage === 'MEDIA_REVIEW' && !scene.videoApproved) {
                        <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video')">Generate video (configured mode)</button>
                        @if (!scene.animationDirection?.startsWith('template:')) {
                          @if (scene.imageApproved) { <small>Approved scene image will be reused by LTX.</small> }
                          @else { <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'image')">Generate reference image for review</button> }
                          <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video', 'fast')">LTX fast · 448 × 800</button>
                          <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video', 'quality')">LTX quality · 640 × 1152</button>
                          <small>Quality mode needs more GPU time. Use 3-second shots for the tested 6 GB profile.</small>
                        }
                      }
                    } @else { <small>Image: {{ scene.imageApproved ? 'Approved' : 'Needs review' }} · Voice: {{ scene.voiceApproved ? 'Approved' : 'Needs review' }}</small>
                      @if(scene.shotEngine==='layered-2d'){<small>Approve image and voice first. Animation duration follows recording.</small>@if(scene.timing;as t){<small [class.error]="t.splitRequired">Voice {{t.audioSeconds.toFixed(1)}}s · animation {{t.effectiveSeconds}}s · {{t.message}}</small>}<small>2D animation: {{scene.videoApproved?'Approved':'Needs review'}}</small>@if(project.scriptId&&!scene.videoApproved){<button type="button" [disabled]="busy()||!scene.imageApproved||!scene.voiceApproved||scene.timing?.splitRequired" (click)="generate(project.scriptId,scene.id,'video')">Generate 2D animation</button><a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:project.id}">Review media</a>}}@else if(scene.shotEngine==='ltx'){<small>Cinematic clip: {{scene.videoApproved?'Approved':'Needs review'}}</small><button type="button" [disabled]="busy()" (click)="useStillMotion(project,scene)">Use stable camera motion instead</button>
                        @if(project.scriptId && !scene.videoApproved){<button type="button" [disabled]="busy()||!scene.imageApproved" (click)="generate(project.scriptId,scene.id,'video')">Generate cinematic clip</button><a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:project.id}">Import or review clip</a>}}
                    }
                    @if (project.stage === 'MEDIA_REVIEW' && project.script.productionMode !== 'VISUAL_STORY') {
                      @if (!scene.imageApproved) { <button type="button" [disabled]="busy()" (click)="generate(project.script.id, scene.id, 'image')">{{scene.shotEngine==='layered-2d'?'Compose 2D frame':'Generate image'}}</button> }
                      @if (!scene.voiceApproved) { <button type="button" [disabled]="busy()" (click)="generate(project.script.id, scene.id, 'voice')">Generate voice</button> }
                    }
                  </article>
                }
                @if (project.mediaJobs.length) {
                  <h3>Recent generation jobs</h3>
                  @for (job of project.mediaJobs; track job.id) {
                    <article><strong>{{ job.jobType === 'scene-image' ? 'Scene image' : job.jobType === 'scene-voice' ? 'Scene voice' : 'Media generation' }}</strong>
                      <small>{{ jobLabel(job.status) }} · {{ job.progress }}% · Attempts: {{ job.attempts }}</small>
                      @if (job.errorMessage) { <p class="error">{{ job.errorMessage }}</p> }
                    </article>
                  }
                }
                @if (project.renders.length) {
                  <h3>Render projects</h3>
                  @for (render of project.renders; track render.id) {
                    <article><strong>{{ render.title }}</strong><small>{{ render.format }} · {{ renderLabel(render.status) }}</small>
                      @if (render.errorMessage) { <p class="error">{{ render.errorMessage }}</p> }
                      @if (render.renderJobs[0]; as job) {
                        <small>Latest render: {{ jobLabel(job.status) }} · {{ job.progress }}% · Attempts: {{ job.attempts }}</small>
                        @if (job.errorMessage && job.errorMessage !== render.errorMessage) { <p class="error">{{ job.errorMessage }}</p> }
                      }
                    </article>
                  }
                  <small>Check render freshness and quality in Render Studio.</small>
                }
              }
              }
              @if (tab() === 'research') {
                <h3>Project research</h3><research-strategy [strategy]="project.researchStrategy" [expanded]="true"/>
                @if(!project.researchStrategy&&project.idea){<p>No linked research strategy was frozen for this older project. Start a new project from a newly researched idea to use evidence-linked generation.</p>}
                @if (project.idea; as idea) {
                  <p><strong>{{ idea.title }}</strong></p><p>{{ idea.description }}</p><p>{{ idea.rationale }}</p>
                  @if (idea.keywords.length) { <p>Keywords: @for (keyword of idea.keywords; track keyword.id; let last = $last) { {{ keyword.term }}{{ last ? '' : ', ' }} }</p> }
                } @else { <p>No idea is linked to this project.</p> }
                @if (project.research; as research) {
                  @for (source of research.sources; track source.id) {
                    <article><strong>{{ source.title || 'Untitled source' }}</strong><p>{{ source.snippet }}</p><small>{{ source.verified ? 'Verified' : 'Not verified' }}</small></article>
                  } @empty { <p>No sources were recorded for the linked research.</p> }
                } @else { <p>No channel-owned research is linked to this idea.</p> }
                <a [routerLink]="['/channels',context.selectedChannelId(),'research']">Open channel research</a>
              }
              @if (tab() === 'script') {
                <h3>Project script</h3>
                @if (project.script; as script) {
                  <p>{{ script.title }} · v{{ script.version }} · {{ contentStatus(script.status) }}</p>
                  @if (script.content?.summary) { <p>{{ script.content?.summary }}</p> }
                  @if(script.content?.qualityReview;as review){<p>Editorial quality: {{review.decision.replaceAll('_',' ')}}</p>}
                  @for(warning of script.content?.qualityWarnings??[];track $index){<p class="error">{{warning}}</p>}
                  <a [routerLink]="['/channels',context.selectedChannelId(),'studio']" [queryParams]="{ projectId: project.id, scriptId: script.id }">Open project script</a>
                  <a [routerLink]="['/channels',context.selectedChannelId(),'approvals']" [queryParams]="{ projectId: project.id }">Review script</a>
                } @else {
                  <p>No script is linked.</p><a [routerLink]="['/channels',context.selectedChannelId(),'studio']" [queryParams]="{ projectId: project.id }">Generate a project script</a>
                }
              }
              @if (tab() === 'characters') {
                <h3>Characters referenced by this project's scenes</h3>
                @for (character of project.characters; track character.id) {
                  <article><strong>{{ character.name }}</strong><small>{{ contentStatus(character.status) }}</small></article>
                } @empty { <p>No characters are linked to these scenes.</p> }
                @if (project.missingCharacterReferences) { <p class="error">{{ project.missingCharacterReferences }} character reference(s) are invalid or unavailable in this channel.</p> }
                <a [routerLink]="['/channels',context.selectedChannelId(),'characters']">Open channel character library</a>
              }
              @if (tab() === 'storyboard') {
                <h3>Production timeline</h3>
                <p>{{project.scenes.length}} shots · {{totalDuration(project)}} seconds · {{readyCount(project)}} ready for review/render</p>
                <div style="display:flex;gap:4px;overflow:auto;margin-bottom:16px">@for(shot of project.scenes;track shot.id;let i=$index){<a [href]="'#timeline-'+shot.id" [style.flexGrow]="shot.durationSeconds" [style.background]="(project.productionMode==='VISUAL_STORY'?shot.videoApproved:shot.imageApproved&&shot.voiceApproved&&(!['layered-2d','ltx'].includes(shot.shotEngine||'')||shot.videoApproved))?'#d7f4e3':'#fff0cc'" style="min-width:86px;flex-basis:0;padding:8px;border-radius:6px;color:#243047">{{i+1}} · {{timelineStart(project,i)}}s<br>{{shot.durationSeconds}}s</a>}</div>
                <p>Amber shots need approved media. Use Media to regenerate only missing or rejected assets.</p>
                @if(project.mediaJobs.length){<details><summary>Generation diagnostics · {{failedCount(project)}} failed jobs</summary>@for(job of project.mediaJobs;track job.id){@if(job.status==='FAILED'){<p class="error">{{job.jobType}} · {{job.errorMessage||'Generation failed'}}</p>}}</details>}
                @for (scene of project.scenes; track scene.id) {
                  <article [id]="'timeline-'+scene.id">
                    <strong>{{ scene.sceneNumber }}. {{ scene.title }}</strong><small>{{ scene.durationSeconds }} seconds</small>
                    <p>{{ scene.narration }}</p><p>{{ scene.visualDescription }}</p>
                    <small>Image {{scene.imageApproved?'approved':'pending'}} · Voice {{scene.voiceApproved?'approved':'pending'}} · Clip {{scene.videoApproved?'approved':'pending (if required)'}}</small>
                    @for(q of scene.quality??[];track $index){<small [class.error]="q.decision==='FAIL'">{{q.kind}} technical/editorial check: {{q.decision}} {{q.issues.join(' · ')}}</small>}
                    <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:project.id}">Review assets in Media</a>@if (scene.animationDirection) { <p>Motion: {{ scene.animationDirection }}</p> }
                    @if(scene.shotEngine==='layered-2d'){<small>Cast, speech and timing remain locked. Camera and atmosphere edits invalidate only this shot's frame and clip; music edits retain approved media.</small>
                      <div style="display:flex;gap:8px;flex-wrap:wrap"><label>Camera<select [ngModel]="directorChoices[scene.id]?.camera??scene.camera??'static'" (ngModelChange)="setDirection(scene,'camera',$event)">@for(c of ['static','slow-push','slow-pull','pan-left','pan-right'];track c){<option [value]="c">{{c}}</option>}</select></label>
                      <label>Atmosphere<select [ngModel]="directorChoices[scene.id]?.atmosphere??scene.atmosphere??'none'" (ngModelChange)="setDirection(scene,'atmosphere',$event)">@for(c of ['none','fog','rain','dust','uneasy-light','night'];track c){<option [value]="c">{{c}}</option>}</select></label>
                      <label>Music<select [ngModel]="directorChoices[scene.id]?.musicMood??scene.musicMood??'auto'" (ngModelChange)="setDirection(scene,'musicMood',$event)">@for(c of ['auto','silence','calm','mystery','suspense','fear','chase','sadness','hope'];track c){<option [value]="c">{{c}}</option>}</select></label>
                      <button [disabled]="busy()||!directorChoices[scene.id]" (click)="saveDirection(project,scene)">Save shot direction</button></div>}@else{<button type="button" [disabled]="busy()" (click)="beginSceneEdit(scene)">Edit scene</button>}
                    @if (editingSceneId() === scene.id) {
                      <form [formGroup]="sceneForm" (ngSubmit)="saveScene()">
                        <label>Scene title<input formControlName="sceneTitle" maxlength="200"></label>
                        <label>Duration (seconds)<input type="number" formControlName="durationSeconds" min="1"></label>
                        @if (project.script?.productionMode !== 'VISUAL_STORY') { <label>Narration<textarea formControlName="narration"></textarea></label> }
                        <label>Motion direction<textarea formControlName="animationDirection"></textarea></label>
                        <label>Visual description<textarea formControlName="visualDescription"></textarea></label>
                        <fieldset><legend>Characters in this scene</legend>
                          @if (charactersError()) { <p role="alert">{{ charactersError() }}</p> }
                          @else if (!charactersLoaded()) { <p>Loading characters...</p> }
                          @else {
                            @for (character of channelCharacters(); track character.id) {
                              <label><input type="checkbox" [checked]="sceneForm.controls.characterIds.value.includes(character.id)"
                                (change)="toggleSceneCharacter(character.id, $event)">{{ character.name }}</label>
                            } @empty { <p>No channel characters available. Create one in Character Studio.</p> }
                            @if (unavailableSceneCharacters()) {
                              <p>{{ unavailableSceneCharacters() }} unavailable character reference(s).</p>
                              <button type="button" (click)="removeUnavailableSceneCharacters()">Remove unavailable references</button>
                            }
                          }
                        </fieldset>
                        <p>Saving changes creates a new script version and requires approval again. Existing media may need regeneration.</p>
                        <button [disabled]="sceneForm.invalid || busy()">Save scene</button>
                        <button type="button" [disabled]="busy()" (click)="editingSceneId.set('')">Cancel</button>
                      </form>
                    }
                  </article>
                } @empty { <p>No scenes have been created for this script.</p> }
                @if (project.stage === 'STORYBOARD' && project.script) { <button type="button" [disabled]="busy()" (click)="breakdown(project.script.id)">Create scenes</button> }
                @if (project.blocker && project.stage !== 'STORYBOARD') { <p>{{ project.blocker }}</p> }
              }
              @if (tab() === 'media') {
                <h3>Scene media</h3>
                @for (scene of project.scenes; track scene.id) {
                  <article><strong>{{ scene.sceneNumber }}. {{ scene.title }}</strong>@if (project.script?.productionMode === 'VISUAL_STORY') {
                      <small>Clip: {{ scene.videoApproved ? 'Approved' : 'Import / review required' }} · {{ scene.durationSeconds }}s</small>
                      <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{ projectId: project.id }">Import or review clip</a>
                      @if (project.scriptId && project.stage === 'MEDIA_REVIEW' && !scene.videoApproved) {
                        <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video')">Generate video (configured mode)</button>
                        @if (!scene.animationDirection?.startsWith('template:')) {
                          @if (scene.imageApproved) { <small>Approved scene image will be reused by LTX.</small> }
                          @else { <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'image')">Generate reference image for review</button> }
                          <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video', 'fast')">LTX fast · 448 × 800</button>
                          <button type="button" [disabled]="busy()" (click)="generate(project.scriptId, scene.id, 'video', 'quality')">LTX quality · 640 × 1152</button>
                          <small>Quality mode needs more GPU time. Use 3-second shots for the tested 6 GB profile.</small>
                        }
                      }
                    } @else { <small>Image: {{ scene.imageApproved ? 'Approved' : 'Needs review' }} · Voice: {{ scene.voiceApproved ? 'Approved' : 'Needs review' }}</small>
                      @if(scene.shotEngine==='layered-2d'){<small>Approve image and voice first. Animation duration follows recording.</small>@if(scene.timing;as t){<small [class.error]="t.splitRequired">Voice {{t.audioSeconds.toFixed(1)}}s · animation {{t.effectiveSeconds}}s · {{t.message}}</small>}<small>2D animation: {{scene.videoApproved?'Approved':'Needs review'}}</small>@if(project.scriptId&&!scene.videoApproved){<button type="button" [disabled]="busy()||!scene.imageApproved||!scene.voiceApproved||scene.timing?.splitRequired" (click)="generate(project.scriptId,scene.id,'video')">Generate 2D animation</button><a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:project.id}">Review media</a>}}@else if(scene.shotEngine==='ltx'){<small>Cinematic clip: {{scene.videoApproved?'Approved':'Needs review'}}</small><button type="button" [disabled]="busy()" (click)="useStillMotion(project,scene)">Use stable camera motion instead</button>
                        @if(project.scriptId && !scene.videoApproved){<button type="button" [disabled]="busy()||!scene.imageApproved" (click)="generate(project.scriptId,scene.id,'video')">Generate cinematic clip</button><a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{projectId:project.id}">Import or review clip</a>}}
                    }</article>
                } @empty { <p>Create scenes before generating media.</p> }
                @if (project.scriptId) { <a [routerLink]="['/channels',context.selectedChannelId(),'media']" [queryParams]="{ projectId: project.id }">Open project media</a> }
              }
              @if (tab() === 'preview') {
                <h3>Project renders</h3>
                @for (render of project.renders; track render.id) {
                  <article><strong>{{ render.title }}</strong><small>{{ render.format }} · {{ renderLabel(render.status) }}</small>@if (render.errorMessage) { <p class="error">{{ render.errorMessage }}</p> }</article>
                } @empty { <p>No renders have been created for this project.</p> }
                @if (project.scriptId) { <a [routerLink]="['/channels',context.selectedChannelId(),'production']" [queryParams]="{ projectId: project.id }">Open project renders</a> }
              }
              @if (tab() === 'timeline') {
                <h3>Shot order</h3>
                <p>Planned shot durations. Narrated scenes may extend to fit their audio.</p>
                @for (scene of project.scenes; track scene.id) {
                  <article><strong>{{scene.sceneNumber}}. {{scene.title}}</strong>
                    <small>{{scene.durationSeconds}} planned seconds</small>@if(scene.timing;as t){<small [class.error]="t.splitRequired">Voice {{t.audioSeconds.toFixed(1)}}s · final {{t.effectiveSeconds}}s · {{t.message}}</small>}
                    <p>{{scene.visualDescription}}</p>
                  </article>
                } @empty { <p>Create a storyboard to see the shot order.</p> }
                <button type="button" (click)="tab.set('storyboard')">Edit storyboard</button>
              }
              @if (tab() === 'seo') { <h3>SEO &amp; Thumbnail</h3><p>SEO is generated from the current final render, script and research.</p><a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:project.id}">Review SEO and thumbnail</a> }
              @if (tab() === 'publishing') { <h3>Publishing</h3><p>Connect your YouTube channel and choose private upload or scheduled publication.</p><a [routerLink]="['/channels',context.selectedChannelId(),'publishing']" [queryParams]="{projectId:project.id}">Open publishing workflow</a> }
            } @else { <p>Select a video project.</p> }
          </section>
        </div>
      }
    </div>
  `,
  styles: [`
    .page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}
    h1{margin:0 0 20px}h2{margin:0 0 10px}form{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:8px;margin-bottom:14px}
    label{display:grid;gap:5px;font-size:11px;color:#738096}input,select,textarea,button{padding:9px;border:1px solid #e7ebf2;border-radius:8px}
    button{background:#6558dc;color:white;cursor:pointer}button:disabled{opacity:.55;cursor:not-allowed}
    .layout{display:grid;grid-template-columns:260px 1fr;gap:12px}.layout section,.empty{background:white;border:1px solid #e7ebf2;border-radius:10px;padding:14px}
    .project{display:grid;width:100%;text-align:left;background:#f7f8fb;color:#172033;margin:6px 0}.project small,article small{display:block;color:#738096;margin-top:4px}
    .heading{display:flex;justify-content:space-between}.heading small{color:#738096}.notice{background:#fff7e8;padding:10px;border-radius:8px}
    .actions{display:flex;flex-wrap:wrap;gap:10px;margin:12px 0}a{color:#6258c9}article{border:1px solid #e7ebf2;border-radius:8px;padding:10px;margin:8px 0}
    .breadcrumbs{font-size:12px;color:#738096}.tabs{display:flex;flex-wrap:wrap;gap:5px;margin:12px 0}.tabs button{background:#f7f8fb;color:#536076}.tabs button.active{background:#6558dc;color:white}
    video{display:block;max-width:100%;max-height:460px;background:#111827;margin:10px 0}.storyboard-json{font-family:monospace;width:100%;box-sizing:border-box}
    article button{margin:8px 6px 0 0}.error{color:#b42318}@media(max-width:900px){form{grid-template-columns:1fr 1fr}.layout{grid-template-columns:1fr}}
  `],
})
export class VideoProjectsPageComponent {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  readonly context = inject(ChannelContextService);
  private readonly projectContext = inject(VideoProjectContextService);
  readonly projects = signal<Project[]>([]);
  readonly ideas = signal<Idea[]>([]);
  readonly calendar = signal<CalendarEntry[]>([]);
  readonly scripts = signal<Script[]>([]);
  readonly channelCharacters = signal<Character[]>([]);
  readonly charactersLoaded = signal(false);
  readonly charactersError = signal('');
  readonly detail = signal<ProjectDetail | null>(null);
  readonly workflow = signal<Workflow | null>(null);
  readonly workflowLoaded = signal(false);
  readonly workflowError = signal('');
  readonly tab = signal<WorkspaceTab>('overview');
  readonly tabs: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'overview', label: 'Overview' }, { id: 'research', label: 'Research' },
    { id: 'script', label: 'Script' }, { id: 'characters', label: 'Characters' },
    { id: 'storyboard', label: 'Storyboard' }, { id: 'media', label: 'Media' },
    { id: 'timeline', label: 'Timeline' }, { id: 'preview', label: 'Preview' },
    { id: 'seo', label: 'SEO & Thumbnail' }, { id: 'publishing', label: 'Publishing' },
  ];
  readonly selectedId = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly editing = signal(false);
  readonly editingSceneId = signal('');
  readonly attachScript = this.fb.nonNullable.control('');
  readonly visualStoryboard = this.fb.nonNullable.control(JSON.stringify({
    title: 'My visual story', summary: 'A short original visual story with a clear beginning and ending.',
    scenes: [
      { sceneTitle: 'Opening', durationSeconds: 3, visualDescription: 'A small bird on a branch in soft morning light.', motionPrompt: 'The bird looks around and gently moves its wings.' },
      { sceneTitle: 'Resolution', durationSeconds: 3, visualDescription: 'The bird flies toward the sunny forest canopy.', motionPrompt: 'Track the bird as it takes flight and exits the frame.' },
    ],
  }, null, 2));
  readonly workflowMode = this.fb.nonNullable.control<WorkflowMode>('HYBRID');
  readonly recoveryConfirmation = 'I CONFIRM THE ORIGINAL WORK HAS STOPPED';
  readonly recoveryText = this.fb.nonNullable.control('');
  private workflowRequest = 0;
  private sceneScriptVersion = 0;
  private editOriginal: { title: string; ideaId: string; calendarId: string } | null = null;
  private sceneOriginal: { sceneTitle: string; durationSeconds: number; narration: string; visualDescription: string; animationDirection: string; characterIds: string[] } | null = null;
  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(200)]],
    ideaId: [''], calendarId: [''], scriptId: [''], productionMode: this.fb.nonNullable.control<'VISUAL_STORY' | 'NARRATED_STORY'>('NARRATED_STORY'),
  });
  readonly editForm = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(200)]],
    ideaId: [''], calendarId: [''],
  });
  readonly sceneForm = this.fb.nonNullable.group({
    sceneTitle: ['', [Validators.required, Validators.maxLength(200)]],
    durationSeconds: [1, [Validators.required, Validators.min(1), Validators.pattern(/^\d+$/)]],
    narration: [''], visualDescription: [''], animationDirection: [''], characterIds: this.fb.nonNullable.control<string[]>([]),
  });

  constructor() {
    effect(onCleanup => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      this.projects.set([]);
      this.ideas.set([]);
      this.calendar.set([]);
      this.scripts.set([]);
      this.channelCharacters.set([]);
      this.charactersLoaded.set(false);
      this.charactersError.set('');
      this.detail.set(null);
      this.workflow.set(null);
      this.workflowLoaded.set(false);
      this.workflowError.set('');
      this.workflowRequest++;
      this.selectedId.set('');
      this.error.set('');
      this.form.reset();
      this.editing.set(false);
      this.editingSceneId.set('');
      if (channelId) {
        this.load(channelId, true);
        const subscription = this.http.get<Character[]>(`${this.base(channelId)}/characters`, { withCredentials: true })
          .subscribe({
            next: characters => {
              if (this.context.selectedChannelId() === channelId) {
                this.channelCharacters.set(characters);
                this.charactersLoaded.set(true);
              }
            },
            error: () => {
              if (this.context.selectedChannelId() === channelId) this.charactersError.set('Could not load channel characters.');
            },
          });
        onCleanup(() => subscription.unsubscribe());
      } else this.projectContext.clear();
    });
    interval(5_000).pipe(takeUntilDestroyed()).subscribe(() => {
      const current = this.workflow();
      if (current && (current.status === 'ACTIVE' || current.status === 'WAITING_APPROVAL' || current.status === 'WAITING_RENDER')) this.refresh();
    });
  }

  private base(channelId: string): string {
    return `http://localhost:3000/api/v1/channels/${channelId}`;
  }

  private load(channelId: string, initial = false, preferredId?: string): void {
    const base = this.base(channelId);
    forkJoin({
      projects: this.http.get<Project[]>(`${base}/video-projects`, { withCredentials: true }),
      ideas: this.http.get<Idea[]>(`${base}/ideas`, { withCredentials: true }),
      calendar: this.http.get<CalendarEntry[]>(`${base}/calendar`, { withCredentials: true }),
      scripts: this.http.get<Script[]>(`${base}/scripts`, { withCredentials: true }),
    }).subscribe({
      next: (data) => {
        if (this.context.selectedChannelId() !== channelId) return;
        this.projects.set(data.projects);
        this.ideas.set(data.ideas);
        this.calendar.set(data.calendar);
        this.scripts.set(data.scripts);
        if (initial) {
          const idea = data.ideas.find((item) => item.id === this.route.snapshot.queryParamMap.get('ideaId'));
          const entry = data.calendar.find((item) => item.id === this.route.snapshot.queryParamMap.get('calendarId'));
          if (entry) this.form.patchValue({ title: entry.title, calendarId: entry.id, ideaId: entry.ideaId ?? '' });
          else if (idea) this.form.patchValue({ title: idea.title, ideaId: idea.id });
        }
        const saved = this.projectContext.selection();
        const requested = preferredId ?? this.route.snapshot.queryParamMap.get('projectId') ??
          (saved?.channelId === channelId ? saved.projectId : this.selectedId());
        const selected = data.projects.find((item) => item.id === requested) ?? data.projects[0];
        if (selected) this.select(selected.id);
        else { this.projectContext.clear(); this.selectedId.set(''); this.detail.set(null); }
      },
      error: () => { if (this.context.selectedChannelId() === channelId) this.error.set('Could not load projects and channel resources.'); },
    });
  }

  select(projectId: string): void {
    const channelId = this.context.selectedChannelId();
    const project = this.projects().find(item => item.id === projectId);
    if (!channelId || !project) return;
    if (this.selectedId() !== projectId) {
      this.editing.set(false);
      this.editingSceneId.set('');
      this.tab.set('overview');
      this.detail.set(null);
      this.workflow.set(null);
      this.workflowLoaded.set(false);
      this.workflowError.set('');
      this.workflowRequest++;
      this.recoveryText.reset();
      this.visualStoryboard.reset();
    }
    this.error.set('');
    this.selectedId.set(projectId);
    this.projectContext.select(channelId, projectId, project.title);
    this.attachScript.setValue('');
    this.refresh();
  }

  refresh(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    if (!channelId || !projectId) return;
    this.http.get<ProjectDetail>(`${this.base(channelId)}/video-projects/${projectId}`, { withCredentials: true })
      .subscribe({
        next: (detail) => {
          if (this.context.selectedChannelId() === channelId && this.selectedId() === projectId) this.detail.set(detail);
        },
        error: (error) => {
          if (this.context.selectedChannelId() === channelId && this.selectedId() === projectId) {
            this.detail.set(null);
            this.error.set(error.error?.message ?? 'Could not load the video project.');
          }
        },
      });
    this.refreshWorkflow(channelId, projectId);
  }

  private refreshWorkflow(channelId: string, projectId: string): void {
    const request = ++this.workflowRequest;
    this.http.get<Workflow | null>(`${this.base(channelId)}/video-projects/${projectId}/workflows/latest`, { withCredentials: true })
      .subscribe({
        next: workflow => {
          if (request !== this.workflowRequest || this.context.selectedChannelId() !== channelId || this.selectedId() !== projectId) return;
          const previous = this.workflow();
          this.workflow.set(workflow);
          this.workflowLoaded.set(true);
          this.workflowError.set('');
          if (previous?.status === 'ACTIVE' && workflow?.status !== 'ACTIVE') this.load(channelId, false, projectId);
        },
        error: () => {
          if (request === this.workflowRequest && this.context.selectedChannelId() === channelId && this.selectedId() === projectId) {
            this.workflowLoaded.set(false);
            this.workflowError.set('Could not load the production workflow. Refresh to try again.');
          }
        },
      });
  }

  importStoryboard(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    if (!channelId || !projectId || this.busy() || this.detail()?.scriptId) return;
    let storyboard: unknown;
    try { storyboard = JSON.parse(this.visualStoryboard.value); }
    catch { this.error.set('Storyboard JSON is invalid. Check commas and quotation marks.'); return; }
    this.perform(`${this.base(channelId)}/video-projects/${projectId}/visual-storyboard`, { storyboard }, () => {
      if (this.selectedId() === projectId) this.load(channelId, false, projectId);
    });
  }

  renderId(run: Workflow, stage: 'RENDER' | 'FINAL_RENDER'): string | undefined {
    return run.stages.find(item => item.name === stage)?.output?.renderProjectId;
  }

  renderUrl(id: string): string {
    return `${this.base(this.context.selectedChannelId() ?? '')}/render-projects/${id}/outputs/MP4`;
  }

  startWorkflow(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    if (!channelId || !projectId || this.busy()) return;
    this.perform(`${this.base(channelId)}/video-projects/${projectId}/workflows`, { mode: this.workflowMode.value }, () => {
      if (this.selectedId() === projectId) this.refresh();
    });
  }

  workflowAction(action: 'continue' | 'cancel' | 'recover-stopped'): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    const workflow = this.workflow();
    if (!channelId || !projectId || !workflow || this.busy()) return;
    if (action === 'recover-stopped' && this.recoveryText.value !== this.recoveryConfirmation) return;
    this.perform(`${this.base(channelId)}/video-projects/${projectId}/workflows/${workflow.id}/${action}`,
      action === 'recover-stopped' ? { confirmedStopped: true } : {}, () => {
        if (this.selectedId() === projectId) { this.recoveryText.reset(); this.refresh(); }
      });
  }

  create(): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.form.invalid || this.busy()) return;
    const value = this.form.getRawValue();
    this.perform(`${this.base(channelId)}/video-projects`, {
      title: value.title, productionMode: value.productionMode,
      ...(value.ideaId ? { ideaId: value.ideaId } : {}),
      ...(value.calendarId ? { calendarId: value.calendarId } : {}),
      ...(value.scriptId ? { scriptId: value.scriptId } : {}),
    }, (project: { id: string }) => {
      this.form.reset();
      this.load(channelId, false, project.id);
    });
  }

  beginEdit(project: ProjectDetail): void {
    this.error.set('');
    this.editOriginal = {
      title: project.title, ideaId: project.ideaId ?? '', calendarId: project.calendarId ?? '',
    };
    this.editForm.setValue(this.editOriginal);
    this.editing.set(true);
  }

  saveEdit(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    if (!channelId || !projectId || !this.editOriginal || this.editForm.invalid || this.busy()) return;
    const value = this.editForm.getRawValue();
    const body = {
      ...(value.title !== this.editOriginal.title ? { title: value.title } : {}),
      ...(value.ideaId !== this.editOriginal.ideaId ? { ideaId: value.ideaId || null } : {}),
      ...(value.calendarId !== this.editOriginal.calendarId ? { calendarId: value.calendarId || null } : {}),
    };
    if (!Object.keys(body).length) { this.editing.set(false); return; }
    this.error.set('');
    this.busy.set(true);
    this.http.patch(
      `${this.base(channelId)}/video-projects/${projectId}`,
      body,
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        if (this.context.selectedChannelId() !== channelId || this.selectedId() !== projectId) return;
        this.editing.set(false);
        this.load(channelId, false, projectId);
      },
      error: (error) => {
        if (this.context.selectedChannelId() === channelId && this.selectedId() === projectId) {
          this.error.set(error.error?.message ?? 'Could not update the video project.');
        }
      },
    });
  }

  directorChoices:Record<string,{camera?:string;atmosphere?:string;musicMood?:string}>={};
  failedCount(p:ProjectDetail){return p.mediaJobs.filter(j=>j.status==='FAILED').length}
  totalDuration(p:ProjectDetail){return p.scenes.reduce((s,r)=>s+r.durationSeconds,0)}
  timelineStart(p:ProjectDetail,i:number){return p.scenes.slice(0,i).reduce((s,r)=>s+r.durationSeconds,0)}
  readyCount(p:ProjectDetail){return p.scenes.filter(s=>p.productionMode==='VISUAL_STORY'?s.videoApproved:s.imageApproved&&s.voiceApproved&&(!['layered-2d','ltx'].includes(s.shotEngine??'')||s.videoApproved)).length}
  setDirection(scene:Scene,k:'camera'|'atmosphere'|'musicMood',v:string){this.directorChoices[scene.id]={...this.directorChoices[scene.id],[k]:v}}
  saveDirection(p:ProjectDetail,s:Scene){const ch=this.context.selectedChannelId(),d=this.directorChoices[s.id];if(!ch||!p.script||!d||this.busy()||!window.confirm('Save a new script revision? Approve it again before producing media.'))return;
    this.busy.set(true);this.error.set('');this.http.patch(this.base(ch)+'/scripts/'+p.script.id+'/scenes/'+s.id,{expectedScriptVersion:p.script.version,...(d.camera?{layeredCamera:d.camera}:{}),...(d.atmosphere?{layeredAtmosphere:d.atmosphere}:{}),...(d.musicMood?{musicMood:d.musicMood}:{})},{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})}).pipe(finalize(()=>this.busy.set(false))).subscribe({next:()=>{delete this.directorChoices[s.id];if(this.context.selectedChannelId()===ch)this.load(ch,false,p.id)},error:e=>this.error.set(e.error?.message??'Could not save shot direction')});
  }
  beginSceneEdit(scene: Scene): void {
    const script = this.detail()?.script;
    if (!script) return;
    this.error.set('');
    this.sceneScriptVersion = script.version;
    this.sceneOriginal = {
      sceneTitle: scene.title, durationSeconds: scene.durationSeconds, narration: scene.narration,
      visualDescription: scene.visualDescription, animationDirection: scene.animationDirection ?? '', characterIds: [...scene.characterIds],
    };
    this.sceneForm.setValue(this.sceneOriginal);
    this.editingSceneId.set(scene.id);
  }

  toggleSceneCharacter(id: string, event: Event): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const current = this.sceneForm.controls.characterIds.value;
    this.sceneForm.controls.characterIds.setValue(
      input.checked ? [...new Set([...current, id])] : current.filter(characterId => characterId !== id),
    );
  }

  unavailableSceneCharacters(): number {
    const available = new Set(this.channelCharacters().map(character => character.id));
    return this.sceneForm.controls.characterIds.value.filter(id => !available.has(id)).length;
  }

  removeUnavailableSceneCharacters(): void {
    const available = new Set(this.channelCharacters().map(character => character.id));
    this.sceneForm.controls.characterIds.setValue(this.sceneForm.controls.characterIds.value.filter(id => available.has(id)));
  }

  useStillMotion(project: ProjectDetail, scene: Scene): void {
    const channelId=this.context.selectedChannelId(),scriptId=project.scriptId;
    if(!channelId||!scriptId||!project.script||this.busy()||!window.confirm('Use the approved image and narration instead of LTX for this shot? The script will require approval again; unchanged approved assets are retained.'))return;
    this.error.set('');this.busy.set(true);
    this.http.patch(`${this.base(channelId)}/scripts/${scriptId}/scenes/${scene.id}`,{shotEngine:'still-motion',expectedScriptVersion:project.script.version},
      {withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})})
      .pipe(finalize(()=>this.busy.set(false))).subscribe({next:()=>this.load(channelId,false,project.id),error:e=>this.error.set(e.error?.message??'Could not switch shot engine')});
  }

  saveScene(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    const scriptId = this.detail()?.scriptId;
    const sceneId = this.editingSceneId();
    const original = this.sceneOriginal;
    if (!channelId || !projectId || !scriptId || !sceneId || !original || !this.sceneScriptVersion || this.sceneForm.invalid || this.busy()) return;
    const value = this.sceneForm.getRawValue();
    const body = {
      ...(value.sceneTitle !== original.sceneTitle ? { sceneTitle: value.sceneTitle } : {}),
      ...(value.durationSeconds !== original.durationSeconds ? { durationSeconds: value.durationSeconds } : {}),
      ...(value.narration !== original.narration ? { narration: value.narration } : {}),
      ...(value.visualDescription !== original.visualDescription ? { visualDescription: value.visualDescription } : {}),
      ...(value.animationDirection !== original.animationDirection ? { animationDirection: value.animationDirection } : {}),
      ...(JSON.stringify(value.characterIds) !== JSON.stringify(original.characterIds) ? { characterIds: value.characterIds } : {}),
    };
    if (!Object.keys(body).length) { this.editingSceneId.set(''); return; }
    this.error.set('');
    this.busy.set(true);
    this.http.patch(
      `${this.base(channelId)}/scripts/${scriptId}/scenes/${sceneId}`, { ...body, expectedScriptVersion: this.sceneScriptVersion },
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        if (this.context.selectedChannelId() !== channelId || this.selectedId() !== projectId) return;
        this.editingSceneId.set('');
        this.load(channelId, false, projectId);
      },
      error: error => {
        if (this.context.selectedChannelId() === channelId && this.selectedId() === projectId) {
          this.error.set(error.error?.message ?? 'Could not update the scene.');
        }
      },
    });
  }

  attach(): void {
    const channelId = this.context.selectedChannelId();
    const projectId = this.selectedId();
    if (!channelId || !projectId || !this.attachScript.value || this.busy()) return;
    this.perform(`${this.base(channelId)}/video-projects/${projectId}/script`,
      { scriptId: this.attachScript.value }, () => this.load(channelId, false, projectId));
  }

  breakdown(scriptId: string): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.busy()) return;
    this.perform(`${this.base(channelId)}/scripts/${scriptId}/scenes/breakdown`, {}, () => this.refresh());
  }

  generate(scriptId: string, sceneId: string, kind: 'image' | 'voice' | 'video', videoPreset?: 'fast' | 'quality'): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.busy()) return;
    this.perform(`${this.base(channelId)}/scripts/${scriptId}/scenes/${sceneId}/generate-${kind}`, videoPreset ? { videoPreset } : {}, () => this.refresh());
  }

  private perform<T>(url: string, body: object, next: (result: T) => void): void {
    const channelId = this.context.selectedChannelId();
    this.error.set('');
    this.busy.set(true);
    this.http.post<T>(url, body, {
      withCredentials: true,
      headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }),
    }).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (result) => { if (this.context.selectedChannelId() === channelId) next(result); },
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) this.error.set(error.error?.message ?? 'The project action failed.');
      },
    });
  }

  stageLabel(stage: ProjectDetail['stage']): string {
    return {
      SCRIPT: 'Script needed', SCRIPT_REVIEW: 'Script review', STORYBOARD: 'Scenes needed',
      MEDIA_REVIEW: 'Media review', RENDER: 'Media approved',
    }[stage];
  }

  jobLabel(status: JobStatus): string {
    return {
      QUEUE_PENDING: 'Queued', RUNNING: 'In progress', COMPLETED: 'Completed',
      FAILED: 'Action required', CANCELLED: 'Cancelled',
    }[status];
  }

  renderLabel(status: string): string {
    const labels: Record<string, string> = {
      DRAFT: 'Draft', QUEUE_PENDING: 'Queued', RENDERING: 'Rendering video',
      READY: 'Ready', FAILED: 'Action required', CANCELLED: 'Cancelled',
    };
    return labels[status] ?? status;
  }

  workflowRunning(workflow: Workflow): boolean {
    return workflow.stages.some(stage => stage.status === 'RUNNING');
  }

  completedStages(workflow: Workflow): number {
    return workflow.stages.filter(stage => stage.status === 'COMPLETED').length;
  }

  contentStatus(status: string): string {
    const labels: Record<string, string> = { DRAFT: 'Draft', APPROVED: 'Approved', ACTIVE: 'Active', ARCHIVED: 'Archived' };
    return labels[status] ?? 'Unknown';
  }

  tabLabel(): string {
    return this.tabs.find(item => item.id === this.tab())?.label ?? 'Overview';
  }

  workflowStatus(status: Workflow['status']): string {
    return {
      COMPLETED: 'Export ready', ACTIVE: 'In progress', WAITING_APPROVAL: 'Waiting for approval',
      WAITING_MANUAL: 'Waiting for action', WAITING_RENDER: 'Rendering video', FAILED: 'Action required', CANCELLED: 'Cancelled',
    }[status];
  }

  workflowStage(stage: string): string {
    const labels: Record<string, string> = {
      SCRIPT: 'Script generation', SCRIPT_REVIEW: 'Script review',
      STORYBOARD: 'Storyboard creation', MEDIA: 'Media preparation',
      MEDIA_REVIEW: 'Media review', RENDER: 'Preview render', PREVIEW_RENDER: 'Preview render',
      CLIPS: 'Animation clip generation', FINAL_REVIEW: 'Preview review', FINAL_RENDER: 'Final render', FINAL_RENDERING: 'Final render', SEO: 'SEO preparation',
      EXPORT_READY: 'Final video ready', PUBLISHING_UNAVAILABLE: 'Publishing unavailable', INPUT_CHANGED: 'Input changed',
    };
    return labels[stage] ?? stage;
  }
}
