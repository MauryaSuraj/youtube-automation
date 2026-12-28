import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, catchError, finalize, switchMap, timer } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';

interface ProviderHealth {
  image: { status: 'healthy' | 'unhealthy'; detail?: string };
  imageConfiguration?: {
    state: 'checks_passed' | 'blocked' | 'unknown';
    detail: string;
    workflow?: string;
    checkpoint?: string;
    sampler?: string;
  };
  cutout?:{state:string;detail:string;model?:string;busy?:boolean};
  layered2dConfiguration?:{state:string;detail:string;checkpoint?:string;workflow?:string};
  layered2dVariantConfiguration?:{state:string;detail:string;checkpoint?:string;workflow?:string};
  layered2dBackgroundConfiguration?:{state:string;detail:string;checkpoint?:string;workflow?:string};
  episodeReferenceConfiguration?:{state:string; detail:string;workflow?:string};
  characterViewConfiguration?:{state:string; detail:string;workflow?:string};
  characterFrontConfiguration?:{state:string; detail:string;workflow?:string};
  cinematicReferenceConfiguration?:{state:string; detail:string;workflow?:string};
  characterPoseConfiguration?:{state:string; detail:string;workflow?:string};
  videoConfiguration?: {state:string;detail:string;preset?:string;outputWidth?:number;outputHeight?:number};
  voice: { status: 'healthy' | 'unhealthy'; provider: string; detail?: string };
  storage?: {
    status: 'healthy' | 'unhealthy' | 'disabled';
    detail?: string;
    capacityStatus?: 'available' | 'unknown';
    availableBytes?: number;
    totalBytes?: number;
    capacityDetail?: string;
  };
}

interface GpuStatus {
  state: 'idle' | 'reserved' | 'uncertain' | 'unavailable';
  provider: string | null;
  providerJobId: string | null;
  heartbeatAt: string | null;
  detail: string;
}

@Component({
  standalone: true,
  template: `
    <div class="page">
      <header><p>AI INFRASTRUCTURE</p><h1>Models & Providers</h1></header>
      <div class="grid">
        <article>
          <strong>Ollama</strong><small>Installed text models</small>
          @for (model of models(); track model.name) {
            <small>{{ model.name }}{{ model.isDefault ? ' · default' : '' }}</small>
          } @empty {
            @if (modelLoading()) { <small>Checking...</small> }
            @else if (!modelError()) { <small>No models available.</small> }
          }
          @if (modelError()) { <small role="alert">{{ modelError() }}</small> }
        </article>
        <article>
          <strong>ComfyUI</strong><small>Image and video provider checks</small>
          @if (health(); as status) {
            <small>{{ status.image.status }}</small>
            @if (status.image.detail) { <small>{{ status.image.detail }}</small> }
            @if (status.episodeReferenceConfiguration; as ref) {
              <small>Episode identity workflow: {{ref.state==='checks_passed'?'checks passed':ref.state}} · {{ref.workflow||'not configured'}}</small>
              <small>{{ref.detail}}</small>
            }
            @if (status.characterFrontConfiguration; as front) {<small>Wardrobe master: {{front.state}} · {{front.workflow}}</small><small>{{front.detail}}</small>}
            @if (status.cinematicReferenceConfiguration; as fresh) {<small>Fresh cinematic character &amp; location shots: {{fresh.state}} · {{fresh.workflow}}</small><small>{{fresh.detail}}</small>}
            @if (status.characterViewConfiguration; as cv) {
              <small>Dual-reference angles &amp; expressions: {{cv.state==='checks_passed'?'checks passed':cv.state}} · {{cv.workflow||'not configured'}}</small><small>{{cv.detail}}</small>
            }
            @if (status.characterPoseConfiguration; as cp) {
              <small>Dual-reference back &amp; seated views: {{cp.state==='checks_passed'?'checks passed':cp.state}} · {{cp.workflow||'not configured'}}</small><small>{{cp.detail}}</small>
            }
            @if (status.characterViewConfiguration?.state==='blocked'||status.characterPoseConfiguration?.state==='blocked'||status.characterFrontConfiguration?.state==='blocked'||status.cinematicReferenceConfiguration?.state==='blocked') {
              <small>Install the compatible IPAdapter Plus node package, then run scripts/setup-character-views.ps1 on your Docker host to download the required models.</small>
            }
            @if (status.layered2dConfiguration; as layered) {<small>Layered 2D full-body characters: {{layered.checkpoint||"not configured"}} · {{layered.state.replaceAll("_"," ")}}</small><small>{{layered.detail}}</small>@if(layered.state==="blocked"){<small>Run scripts/setup-layered-2d.ps1 to install the illustration checkpoint and OpenPose.</small>}}
            @if(status.layered2dVariantConfiguration;as variant){<small>Layered 2D variants: {{variant.state.replaceAll("_"," ")}}</small><small>{{variant.detail}}</small>}
            @if(status.layered2dBackgroundConfiguration;as bg){<small>Layered 2D environments: {{bg.state.replaceAll("_"," ")}}</small><small>{{bg.detail}}</small>}
            @if (status.imageConfiguration; as configuration) {
              <small>Configuration: {{ configuration.state === 'checks_passed' ? 'checks passed' : configuration.state }}</small>
              @if (configuration.workflow) { <small>Workflow: {{ configuration.workflow }}</small> }
              @if (configuration.checkpoint) { <small>Checkpoint: {{ configuration.checkpoint }}</small> }
              @if (configuration.sampler) { <small>Sampler: {{ configuration.sampler }}</small> }
              <small>{{ configuration.detail }}</small>
            } @else {
              <small>Configuration checks are unavailable on this backend.</small>
            }
          } @else if (healthError()) {
            <small role="alert">{{ healthError() }}</small>
          } @else { <small>Checking...</small> }
          @if (health()?.videoConfiguration; as video) {
            <small>Video: {{ video.state.replaceAll('_',' ') }}</small>
            @if (video.preset) { <small>Configured animation preset: {{ video.preset }} @if (video.outputWidth && video.outputHeight) { · {{ video.outputWidth }} × {{ video.outputHeight }} }</small> }
            <small>{{ video.detail }}</small>
          }
          <button type="button" [disabled]="healthLoading()" (click)="refreshHealth()">Refresh checks</button>
        </article>
        <article>
          <strong>AI character cutout</strong><small>Local CPU background removal</small>
          @if(health()?.cutout; as cutout){<small>{{cutout.state}} @if(cutout.model){· {{cutout.model}}}</small><small>{{cutout.detail}}</small>} @else {<small>Checking...</small>}
          <button type="button" [disabled]="healthLoading()" (click)="refreshHealth()">Refresh checks</button>
        </article>
        <article>
          <strong>Voice</strong><small>Configured provider, Hindi locale</small>
          @if (health(); as status) {
            <small>{{ status.voice.provider }} · {{ status.voice.status }}</small>
            @if (status.voice.detail) { <small>{{ status.voice.detail }}</small> }
            @if (status.voice.provider==='piper' && status.voice.status==='healthy') {
              <label>Listen to a Hindi voice
                <select #voice><option value="default">Default narrator</option><option value="hi_IN-rohan-medium">Rohan</option><option value="hi_IN-pratham-medium">Pratham</option><option value="hi_IN-priyamvada-medium">Priyamvada</option></select>
              </label>
              <button type="button" [disabled]="voiceLoading()" (click)="previewVoice(voice.value)">{{voiceLoading()?'Recording sample…':'Generate voice sample'}}</button>
              @if(voicePreviewUrl()){<audio [src]="voicePreviewUrl()" controls preload="metadata"></audio>}
              @if(voiceError()){<small role="alert">{{voiceError()}}</small>}
            }
          } @else if (healthError()) {
            <small role="alert">{{ healthError() }}</small>
          } @else { <small>Checking...</small> }
        </article>
        <article>
          <strong>Media storage</strong><small>Filesystem write and capacity checks</small>
          @if (health(); as status) {
            @if (status.storage; as storage) {
              <small>Write check: {{ storage.status }}</small>
              @if (storage.detail) { <small>{{ storage.detail }}</small> }
              @if (storage.capacityStatus === 'available' && storage.availableBytes !== undefined && storage.totalBytes !== undefined) {
                <small>Available: {{ formatBytes(storage.availableBytes) }} of {{ formatBytes(storage.totalBytes) }}</small>
              } @else if (storage.capacityStatus === 'unknown') {
                <small>Capacity unavailable: {{ storage.capacityDetail }}</small>
              }
            } @else { <small>Storage checks are unavailable on this backend.</small> }
          } @else if (healthError()) {
            <small role="alert">{{ healthError() }}</small>
          } @else { <small>Checking...</small> }
        </article>
        <article>
          <strong>GPU reservation</strong><small>Application scheduler snapshot</small>
          @if (gpu(); as status) {
            <small>{{ status.state }}{{ status.provider ? ' · ' + status.provider : '' }}</small>
            @if (status.providerJobId) { <small>Provider job: {{ status.providerJobId }}</small> }
            @if (status.heartbeatAt) { <small>Last heartbeat: {{ status.heartbeatAt }}</small> }
            <small>{{ status.detail }}</small>
            @if (status.state === 'uncertain' && !status.provider) {
              <small>Legacy locks have no worker identity or heartbeat. Do not recover unless you independently identify and stop the original workers and providers.</small>
            }
            @if (status.provider === 'comfyui' && status.providerJobId) {
              <button type="button" [disabled]="recovering()" (click)="recoverGpu()">Recover completed ComfyUI job</button>
              <small>Recovery requires terminal history and an empty ComfyUI queue; a stale heartbeat alone is insufficient.</small>
            }
            @if (status.state === 'reserved' || status.state === 'uncertain') {
              <button type="button" [disabled]="recovering()" (click)="recoverStoppedGpu()">Recover after verified shutdown</button>
              <small>Only use after independently stopping the original worker, provider and all related GPU work. Checks cannot prove those processes stopped.</small>
            }
          } @else if (gpuError()) {
            <small role="alert">{{ gpuError() }}</small>
          } @else { <small>Checking...</small> }
          @if (recoveryError()) { <small role="alert">{{ recoveryError() }}</small> }
          @if (recoveryMessage()) { <small>{{ recoveryMessage() }}</small> }
        </article>
      </div>
    </div>
  `,
  styles: [`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.grid article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:16px}.grid strong,.grid small{display:block}.grid small{color:#738096;margin-top:5px}`],
})
export class ProvidersPageComponent {
  private readonly http = inject(HttpClient);
  private readonly context = inject(ChannelContextService);
  readonly models = signal<Array<{ name: string; isDefault: boolean }>>([]);
  readonly modelLoading = signal(true);
  readonly modelError = signal('');
  readonly health = signal<ProviderHealth | null>(null);
  readonly voiceLoading=signal(false);
  readonly voicePreviewUrl=signal('');
  readonly voiceError=signal('');
  private readonly destroyRef=inject(DestroyRef);
  readonly healthError = signal('');
  readonly healthLoading = signal(false);
  readonly gpu = signal<GpuStatus | null>(null);
  readonly gpuError = signal('');
  readonly recovering = signal(false);
  readonly recoveryError = signal('');
  readonly recoveryMessage = signal('');

  constructor() {
    this.destroyRef.onDestroy(()=>{if(this.voicePreviewUrl())URL.revokeObjectURL(this.voicePreviewUrl())});
    this.http.get<Array<{ name: string; isDefault: boolean }>>(
      'http://localhost:3000/api/v1/ai/models', { withCredentials: true },
    ).subscribe({
      next: (models) => { this.models.set(models); this.modelLoading.set(false); },
      error: () => { this.modelError.set('Could not load installed models.'); this.modelLoading.set(false); },
    });
    this.refreshHealth();
    timer(0, 10_000).pipe(
      switchMap(() => this.http.get<GpuStatus>(
        'http://localhost:3000/api/v1/media/providers/gpu', { withCredentials: true },
      ).pipe(catchError(() => {
        this.gpu.set(null);
        this.gpuError.set('Could not load GPU reservation status. Retrying.');
        return EMPTY;
      }))),
      takeUntilDestroyed(),
    ).subscribe((status) => {
      this.gpuError.set('');
      this.gpu.set(status);
    });
  }

  previewVoice(voice:string):void{
    if(this.voiceLoading())return;
    this.voiceLoading.set(true);this.voiceError.set('');
    if(this.voicePreviewUrl()){URL.revokeObjectURL(this.voicePreviewUrl());this.voicePreviewUrl.set('')}
    this.http.post('http://localhost:3000/api/v1/media/providers/voice-preview',{voice},{responseType:'blob',withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':this.context.csrfToken()})})
      .pipe(takeUntilDestroyed(this.destroyRef),finalize(()=>this.voiceLoading.set(false))).subscribe({
        next:blob=>this.voicePreviewUrl.set(URL.createObjectURL(blob)),
        error:async err=>{try{this.voiceError.set(JSON.parse(await err.error.text()).message??'Preview failed')}catch{this.voiceError.set('Preview failed; refresh provider checks.')}}});
  }
  refreshHealth(): void {
    if (this.healthLoading()) return;
    this.healthLoading.set(true);
    this.health.set(null);
    this.healthError.set('');
    this.http.get<ProviderHealth>(
      'http://localhost:3000/api/v1/media/providers/health', { withCredentials: true },
    ).pipe(finalize(() => this.healthLoading.set(false))).subscribe({
      next: (health) => this.health.set(health),
      error: () => this.healthError.set('Could not load provider health.'),
    });
  }

  recoverGpu(): void {
    if (this.recovering()) return;
    this.recovering.set(true);
    this.recoveryError.set('');
    this.recoveryMessage.set('');
    this.http.post<{ state: 'released' }>(
      'http://localhost:3000/api/v1/media/providers/gpu/recover',
      {},
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.recovering.set(false))).subscribe({
      next: () => this.recoveryMessage.set('Reservation released. GPU status will refresh automatically.'),
      error: (error) => this.recoveryError.set(error.error?.message ?? 'Could not verify or recover the GPU reservation.'),
    });
  }

  recoverStoppedGpu(): void {
    if (this.recovering()) return;
    const phrase = 'I verified the original worker, provider, and related GPU work stopped';
    const confirmation = window.prompt(
      'Stop the original backend worker and provider process, verify all related GPU work has ended, then restart the services. ' +
      'Queue checks and stale heartbeats do not prove this. Incorrect recovery can overlap GPU workloads.\n\n' +
      `Type exactly: ${phrase}`,
    );
    if (confirmation === null) return;
    if (confirmation !== phrase) {
      this.recoveryError.set('Confirmation did not match; the reservation was not changed.');
      return;
    }
    this.recovering.set(true);
    this.recoveryError.set('');
    this.recoveryMessage.set('');
    this.http.post<{ state: 'released' }>(
      'http://localhost:3000/api/v1/media/providers/gpu/recover-stopped',
      { confirmation },
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.recovering.set(false))).subscribe({
      next: () => this.recoveryMessage.set('Reservation released after operator confirmation. GPU status will refresh automatically.'),
      error: (error) => this.recoveryError.set(error.error?.message ?? 'Could not recover the GPU reservation.'),
    });
  }

  formatBytes(bytes: number): string {
    return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  }
}
