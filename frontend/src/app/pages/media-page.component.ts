import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { finalize, interval } from 'rxjs';
import { ChannelContextService } from '../channel-context.service';
import { ProjectScopeService } from '../project-scope.service';

interface Job {
  id: string;
  queueName: string;
  status: string;
  attempts: number;
  progress: number;
  errorMessage: string | null;
  cancelRequestedAt: string | null;
}

interface Asset {
  id: string;
  kind: 'SCENE_IMAGE' | 'VOICE_AUDIO' | 'CHARACTER_REFERENCE' | 'SCENE_VIDEO';
  sceneId: string | null;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'CANCELLED' | 'ARCHIVED';
  relativePath: string | null;
  mimeType: string | null;
  metadata: { selectedCharacterView?:string; quality?:{decision:string;issues:string[]};scriptVersion?: number; sceneRevision?: string; durationSeconds?: number; review?: { status?: string; method?: string; reviewerId?: string } } | null;
}

@Component({
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <header><p>CHANNEL MEDIA</p><h1>Media Library</h1><button type="button" (click)="load()">Refresh media</button> <a [routerLink]="['/channels',context.selectedChannelId(),'media-cleanup']">Delete unused media</a></header>
      @if (project(); as selected) {
        <p>Project: <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ projectId: selected.id }">{{ selected.title }}</a></p>
        @if (!selected.scriptId) { <p>This project has no script or media yet.</p> }
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (!context.selectedChannel()) {
        <div class="empty">Select a channel first.</div>
      } @else {
        @if (project()?.script?.productionMode === 'VISUAL_STORY' || hasCinematicShots()) {
          <section class="import-panel">
            <h2>Import scene clips</h2>
            <p>Choose an original or authorized H.264 MP4 or WebM (max 50 MB, 60 seconds). WebM is converted to MP4. Each clip must be at least as long as its shot. Visual-only stories export silently; cinematic episode clips use the approved narration track.</p>
            @if (project()?.script?.status !== 'APPROVED') {
              <p>Approve the storyboard before importing media.</p>
              <a [routerLink]="['/channels',context.selectedChannelId(),'approvals']" [queryParams]="{projectId: project()?.id}">Review storyboard</a>
            } @else {
              @for (scene of videoShots(); track scene.id) {
                <article>
                  <strong>{{scene.sceneNumber}}. {{scene.title}} · {{scene.durationSeconds}}s</strong>
                  @if (scene.animationDirection) { <p>{{scene.animationDirection}}</p> }
                  <label>Video clip (MP4 or WebM) <input type="file" accept="video/mp4,video/webm,.mp4,.webm" [disabled]="uploading()" (change)="importVideo(scene.id, $event)"></label>
                </article>
              } @empty { <p>Create storyboard scenes in the project first.</p> }
              @if (uploading()) { <p>Uploading and validating video…</p> }
            }
          </section>
        }
        @if (project()?.script?.status === 'APPROVED' && episodeShots().length) {
          <section class="import-panel"><h2>Import approved shot images</h2><p>Use this for group shots or when generated faces do not match. Imported images must be reviewed before rendering.</p>
            @for (scene of episodeShots(); track scene.id) {
              <article><strong>{{scene.sceneNumber}}. {{scene.title}}</strong><label>PNG or JPEG (max 10 MB) <input type="file" accept="image/png,image/jpeg" [disabled]="uploading()" (change)="importVideo(scene.id,$event,'image')"></label></article>
            }
          </section>
        }
        <div class="grid">
          <section>
            <h2>Jobs</h2>
            @for (job of jobs(); track job.id) {
              <article>
                <strong>{{ job.queueName }}</strong>
                <small>{{ job.status }} · {{ job.progress }}%</small>
                <p>{{ job.errorMessage || 'No errors' }}</p>
                @if (job.status === 'QUEUE_PENDING' && job.attempts === 0) {
                  <button type="button" [disabled]="cancelling().has(job.id)" (click)="cancelJob(job)">
                    Cancel queued job
                  </button>
                }
                @if (job.status === 'RUNNING' && (job.queueName === 'image-generation' || job.queueName === 'video-generation')) {
                  @if (job.cancelRequestedAt) {
                    <p>Cancellation requested; waiting for the renderer to stop this job.</p>
                  } @else {
                    <button type="button" [disabled]="cancelling().has(job.id)" (click)="cancelJob(job)">
                      Request generation cancellation
                    </button>
                  }
                }
                @if ((job.status === 'RUNNING' || job.status === 'QUEUE_PENDING') && job.attempts > 0) {
                  <button type="button" [disabled]="cancelling().has(job.id)" (click)="recoverStoppedJob(job)">
                    Recover stopped job
                  </button>
                }
              </article>
            } @empty {
              <div class="empty">No media jobs.</div>
            }
          </section>

          <section>
            <h2>Assets</h2>
            @for (asset of assets(); track asset.id) {
              <article class="asset-card">
                <div class="asset-heading">
                  <div><strong>{{ assetLabel(asset) }}</strong><small>{{ asset.status }} · {{ !isCurrent(asset) ? 'Previous revision' : asset.metadata?.review?.status === 'APPROVED' ? (asset.metadata?.review?.method==='automatic-quality-validation'?'Technical approval — review manually':'Approved') : asset.metadata?.review?.status==='REJECTED'?'Rejected':'Needs review' }}</small></div>
                  @if (asset.status === 'READY') {
                    @if ((asset.kind === 'SCENE_IMAGE' || asset.kind === 'VOICE_AUDIO' || asset.kind === 'SCENE_VIDEO') && isCurrent(asset) && (asset.metadata?.review?.status !== 'APPROVED'||asset.metadata?.review?.method==='automatic-quality-validation')) {
                      <button type="button" (click)="approveAsset(asset)">Review & approve</button>
                    }
                    @if (isCurrent(asset) && asset.metadata?.review?.status!=='REJECTED' && ['SCENE_IMAGE','VOICE_AUDIO','SCENE_VIDEO'].includes(asset.kind)) {<button type="button" (click)="approveAsset(asset,false)">Reject</button>}
                    <button type="button" (click)="downloadAsset(asset)">Download</button>
                  }
                </div>
                @if(asset.metadata?.selectedCharacterView;as view){<p><strong>Character reference:</strong> {{view.replaceAll('-',' ')}}</p>}
                @if(asset.metadata?.quality;as quality){<p><strong>Quality review: {{quality.decision.replaceAll('_',' ')}}</strong></p>@for(issue of quality.issues;track $index){<small>{{issue}}</small>}}
                @if (asset.relativePath) {
                  <code>{{ asset.relativePath }}</code>
                } @else {
                  <p>Not generated.</p>
                }
                @if (asset.status === 'READY' && asset.kind === 'SCENE_VIDEO') {
                  <video controls preload="metadata" crossorigin="use-credentials" [src]="assetUrl(asset)"></video>
                  @if (asset.metadata?.durationSeconds; as duration) { <small>{{duration}} seconds</small> }
                }
                @if (asset.status === 'READY' && previewUrls()[asset.id]; as preview) {
                  @if (asset.kind === 'SCENE_IMAGE') {
                    <img [src]="preview" alt="Generated scene image">
                  } @else if (asset.kind === 'VOICE_AUDIO') {
                    <audio [src]="preview" controls></audio>
                  }
                }
              </article>
            } @empty {
              <div class="empty">No media assets.</div>
            }
          </section>
        </div>
      }
    </div>
  `,
  styles: [`
    .page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}
    h1{margin:0 0 20px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
    .grid section{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px}
    .grid article{border:1px solid #e7ebf2;border-radius:8px;padding:10px;margin-top:8px}
    strong,small{display:block}.asset-card small{color:#738096;margin-top:3px}
    code{display:block;overflow-wrap:anywhere;margin:8px 0;font-size:10px;color:#59647a}
    img{width:100%;max-height:360px;object-fit:contain;border-radius:8px;background:#111827}
    video{display:block;width:100%;max-height:420px;background:#111827;margin:8px 0}.import-panel{background:white;border:1px solid #e7ebf2;border-radius:10px;padding:14px;margin:14px 0}.import-panel article{margin:10px 0}
    audio{width:100%;margin-top:8px}.asset-heading{display:flex;justify-content:space-between}
    .asset-heading button{border:1px solid #ddd6fb;border-radius:8px;background:#f8f7ff;color:#6258c9;padding:7px 9px}
    .empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}
  `],
})
export class MediaPageComponent {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private readonly scope = inject(ProjectScopeService);
  readonly context = inject(ChannelContextService);
  readonly project = signal<{ id: string; title: string; scriptId: string | null;
    script?: { productionMode?: string; version: number; status: string } | null;
    scenes?: Array<{id: string; revision: string; title: string; sceneNumber: number; durationSeconds: number; animationDirection?: string; videoApproved: boolean; shotEngine?:string}>;
  } | null>(null);
  readonly uploading = signal(false);
  readonly jobs = signal<Job[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly previewUrls = signal<Record<string, string>>({});
  readonly error = signal('');
  readonly cancelling = signal<Set<string>>(new Set());
  private scopeVersion = 0;
  private scriptId: string | null = null;
  private scopeReady = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearPreviews());
    interval(5000).pipe(takeUntilDestroyed()).subscribe(() => {
      if (this.jobs().some(job => job.status === 'QUEUE_PENDING' || job.status === 'RUNNING')) this.load();
    });
    effect(onCleanup => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      const params = this.params();
      const version = ++this.scopeVersion;
      this.jobs.set([]);
      this.assets.set([]);
      this.project.set(null);
      this.error.set('');
      untracked(() => this.clearPreviews());
      this.scopeReady = false;
      if (!channelId) return;
      const projectId = params.get('projectId');
      const subscription = this.scope.resolve(channelId, projectId).subscribe({
        next: project => {
          if (this.scopeVersion !== version) return;
          this.project.set(project);
          this.scriptId = projectId ? project?.scriptId ?? null : params.get('scriptId');
          if (projectId && !this.scriptId) return;
          this.scopeReady = true;
          this.load();
        },
        error: () => { if (this.scopeVersion === version) this.error.set('The video project is not available in this channel.'); },
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  private clearPreviews(): void {
    for (const url of Object.values(this.previewUrls())) URL.revokeObjectURL(url);
    this.previewUrls.set({});
  }

  load(): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || !this.scopeReady) {
      this.jobs.set([]);
      this.assets.set([]);
      return;
    }
    const scriptId = this.scriptId;
    const version = this.scopeVersion;
    const params = scriptId ? new HttpParams().set('scriptId', scriptId) : new HttpParams();
    this.http.get<Job[]>(
      `http://localhost:3000/api/v1/channels/${channelId}/media/jobs`,
      { withCredentials: true, params },
    ).subscribe({
      next: (jobs) => {
        if (this.context.selectedChannelId() === channelId && this.scopeVersion === version) this.jobs.set(jobs);
      },
      error: () => {
        if (this.context.selectedChannelId() === channelId && this.scopeVersion === version) this.error.set('Could not load media jobs.');
      },
    });
    this.http.get<Asset[]>(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets`,
      { withCredentials: true, params },
    ).subscribe({
      next: (assets) => {
        if (this.context.selectedChannelId() !== channelId || this.scopeVersion !== version) return;
        this.assets.set(assets);
        for (const asset of assets) {
          if (asset.status === 'READY' && asset.kind !== 'SCENE_VIDEO' && !this.previewUrls()[asset.id]) {
            this.loadPreview(channelId, asset, version);
          }
        }
      },
      error: () => {
        if (this.context.selectedChannelId() === channelId && this.scopeVersion === version) this.error.set('Could not load media assets.');
      },
    });
  }

  episodeShots(){return (this.project()?.scenes??[]).filter(s=>s.shotEngine&&s.shotEngine!=='layered-2d')}
  hasCinematicShots(){return this.project()?.scenes?.some(s=>['ltx','layered-2d'].includes(s.shotEngine??''))??false}
  videoShots(){return (this.project()?.scenes??[]).filter(s=>this.project()?.script?.productionMode==='VISUAL_STORY'||['ltx','layered-2d'].includes(s.shotEngine??''))}
  assetLabel(asset: Asset): string {
    const scene = this.project()?.scenes?.find(item => item.id === asset.sceneId);
    const label = asset.kind === 'SCENE_VIDEO' ? 'Video clip' : asset.kind === 'SCENE_IMAGE' ? 'Scene image' :
      asset.kind === 'VOICE_AUDIO' ? 'Voice audio' : 'Character reference';
    return scene ? 'Scene ' + scene.sceneNumber + ' · ' + label : label;
  }

  assetUrl(asset: Asset): string {
    return `http://localhost:3000/api/v1/channels/${this.context.selectedChannelId()}/media/assets/${asset.id}/file`;
  }

  isCurrent(asset: Asset): boolean {
    const project = this.project();
    if (!project?.script) return true;
    const scene = project.scenes?.find(item => item.id === asset.sceneId);
    return Boolean(scene && asset.metadata?.scriptVersion === project.script.version &&
      asset.metadata?.sceneRevision === scene.revision);
  }

  importVideo(sceneId: string, event: Event, kind:'image'|'video'='video'): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const channelId = this.context.selectedChannelId();
    const scriptId = this.scriptId;
    const version = this.scopeVersion;
    if (!file || !channelId || !scriptId || this.uploading() || !this.scopeReady) return;
    if (file.size > (kind==='image'?10:50) * 1024 * 1024) {
      this.error.set(kind==='image'?'The selected image exceeds 10 MB.':'The selected video exceeds 50 MB.');
      input.value = '';
      return;
    }
    const body = new FormData();
    body.append('file', file);
    this.error.set('');
    this.uploading.set(true);
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/scripts/${scriptId}/scenes/${sceneId}/import-${kind}`, body,
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => { this.uploading.set(false); input.value = ''; })).subscribe({
      next: () => { if (this.scopeVersion === version) this.load(); },
      error: error => { if (this.scopeVersion === version) this.error.set(error.error?.message ?? 'Media import failed.'); },
    });
  }

  cancelJob(job: Job): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.cancelling().has(job.id)) return;
    this.error.set('');
    this.cancelling.update((jobs) => new Set(jobs).add(job.id));
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/media/jobs/${job.id}/cancel`,
      {},
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.cancelling.update((jobs) => {
      const next = new Set(jobs);
      next.delete(job.id);
      return next;
    }))).subscribe({
      next: () => { if (this.context.selectedChannelId() === channelId) this.load(); },
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not cancel the job.');
          this.load();
        }
      },
    });
  }

  recoverStoppedJob(job: Job): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId || this.cancelling().has(job.id)) return;
    if (!window.confirm(
      'Only continue after independently verifying that the worker process and all provider processes for this job have stopped. ' +
      'This marks the job failed; it does not stop work or release the GPU reservation. Continue?',
    )) return;
    this.error.set('');
    this.cancelling.update((jobs) => new Set(jobs).add(job.id));
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/media/jobs/${job.id}/recover-stopped`,
      { confirmedStopped: true },
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).pipe(finalize(() => this.cancelling.update((jobs) => {
      const next = new Set(jobs);
      next.delete(job.id);
      return next;
    }))).subscribe({
      next: () => { if (this.context.selectedChannelId() === channelId) this.load(); },
      error: (error) => {
        if (this.context.selectedChannelId() === channelId) {
          this.error.set(error.error?.message ?? 'Could not recover the stopped job.');
          this.load();
        }
      },
    });
  }

  private loadPreview(channelId: string, asset: Asset, version: number): void {
    this.http.get(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets/${asset.id}/file`,
      { withCredentials: true, responseType: 'blob' },
    ).subscribe({
      next: blob => {
        if (this.scopeVersion !== version) return;
        const url = URL.createObjectURL(blob);
        this.previewUrls.update((urls) => {
          if (urls[asset.id]) URL.revokeObjectURL(urls[asset.id]);
          return { ...urls, [asset.id]: url };
        });
      },
      error: () => { if (this.scopeVersion === version) this.error.set('Could not load a media preview.'); },
    });
  }

  downloadAsset(asset: Asset): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) return;
    this.http.get(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets/${asset.id}/file`,
      { withCredentials: true, responseType: 'blob' },
    ).subscribe((blob) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = asset.relativePath?.split('/').pop() ?? 'generated-media';
      anchor.click();
      URL.revokeObjectURL(url);
    });
  }

  approveAsset(asset: Asset,approve=true): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) return;
    const checklist=asset.kind==='VOICE_AUDIO'?'Listen to the full clip: clear Hindi, correct pronunciation, natural pace and no irritating artifacts.':asset.kind==='SCENE_VIDEO'?'Watch the entire clip: character identity, body and hand movement, stable objects, intended camera direction.':'Inspect the image: correct visible character count, identity, clothing, normal faces/hands, intended action, angle and location.';
    if(!window.confirm(approve?checklist+' Confirm that this asset passes your review?':'Reject this asset? It will no longer be eligible for rendering. Generate or upload a replacement.'))return;
    this.error.set('');
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets/${asset.id}/${approve?"approve":"reject"}`,
      {},
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).subscribe({
      next: () => this.load(),
      error: (error) => this.error.set(error.error?.message ?? 'Could not approve asset.'),
    });
  }
}
