import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { ChannelContextService } from '../channel-context.service';

interface Job {
  id: string;
  queueName: string;
  status: string;
  progress: number;
  errorMessage: string | null;
}

interface Asset {
  id: string;
  kind: 'SCENE_IMAGE' | 'VOICE_AUDIO' | 'CHARACTER_REFERENCE';
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'ARCHIVED';
  relativePath: string | null;
  mimeType: string | null;
  metadata: { review?: { status?: string } } | null;
}

@Component({
  standalone: true,
  template: `
    <div class="page">
      <header><p>CHANNEL MEDIA</p><h1>Media Library</h1></header>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (!context.selectedChannel()) {
        <div class="empty">Select a channel first.</div>
      } @else {
        <div class="grid">
          <section>
            <h2>Jobs</h2>
            @for (job of jobs(); track job.id) {
              <article>
                <strong>{{ job.queueName }}</strong>
                <small>{{ job.status }} · {{ job.progress }}%</small>
                <p>{{ job.errorMessage || 'No errors' }}</p>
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
                  <div><strong>{{ asset.kind }}</strong><small>{{ asset.status }} · {{ asset.metadata?.review?.status === 'APPROVED' ? 'Approved' : 'Not approved' }}</small></div>
                  @if (asset.status === 'READY') {
                    @if ((asset.kind === 'SCENE_IMAGE' || asset.kind === 'VOICE_AUDIO') && asset.metadata?.review?.status !== 'APPROVED') {
                      <button type="button" (click)="approveAsset(asset)">Approve</button>
                    }
                    <button type="button" (click)="downloadAsset(asset)">Download</button>
                  }
                </div>
                @if (asset.relativePath) {
                  <code>{{ asset.relativePath }}</code>
                } @else {
                  <p>Not generated.</p>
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
    audio{width:100%;margin-top:8px}.asset-heading{display:flex;justify-content:space-between}
    .asset-heading button{border:1px solid #ddd6fb;border-radius:8px;background:#f8f7ff;color:#6258c9;padding:7px 9px}
    .empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}
  `],
})
export class MediaPageComponent {
  private readonly http = inject(HttpClient);
  readonly context = inject(ChannelContextService);
  readonly jobs = signal<Job[]>([]);
  readonly assets = signal<Asset[]>([]);
  readonly previewUrls = signal<Record<string, string>>({});
  readonly error = signal('');

  constructor() {
    effect(() => {
      this.context.channelVersion();
      this.load();
    });
  }

  private load(): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) {
      this.jobs.set([]);
      this.assets.set([]);
      return;
    }
    this.http.get<Job[]>(
      `http://localhost:3000/api/v1/channels/${channelId}/media/jobs`,
      { withCredentials: true },
    ).subscribe((jobs) => this.jobs.set(jobs));
    this.http.get<Asset[]>(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets`,
      { withCredentials: true },
    ).subscribe((assets) => {
      this.assets.set(assets);
      for (const asset of assets) {
        if (asset.status === 'READY' && !this.previewUrls()[asset.id]) {
          this.loadPreview(channelId, asset);
        }
      }
    });
  }

  private loadPreview(channelId: string, asset: Asset): void {
    this.http.get(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets/${asset.id}/file`,
      { withCredentials: true, responseType: 'blob' },
    ).subscribe((blob) => {
      const url = URL.createObjectURL(blob);
      this.previewUrls.update((urls) => ({ ...urls, [asset.id]: url }));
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

  approveAsset(asset: Asset): void {
    const channelId = this.context.selectedChannelId();
    if (!channelId) return;
    this.error.set('');
    this.http.post(
      `http://localhost:3000/api/v1/channels/${channelId}/media/assets/${asset.id}/approve`,
      {},
      { withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }) },
    ).subscribe({
      next: () => this.load(),
      error: (error) => this.error.set(error.error?.message ?? 'Could not approve asset.'),
    });
  }
}
