import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';
import { ProjectScopeService } from '../project-scope.service';

interface Approval { id: string; entityId: string; entityType: string; status: string; version: number }

@Component({
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <header><p>CREATIVE REVIEW</p><h1>Approvals</h1></header>
      @if (project(); as selected) {
        <p>Project: <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ projectId: selected.id }">{{ selected.title }}</a></p>
        @if (!selected.scriptId) { <p>This project has no script to review.</p> }
      }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <div class="list">
        @for (approval of approvals(); track approval.id) {
          <article>
            <div><strong>{{ approval.entityType }}</strong><small>Version {{ approval.version }} · {{ approval.status }}</small></div>
            @if (approval.entityType === 'CHARACTER') {
              <a [routerLink]="['/channels',context.selectedChannelId(),'characters']" [queryParams]="{ characterId: approval.entityId }">Open Character Studio to review the sheet</a>
            } @else if (approval.status === 'PENDING') {
              <div><button (click)="review(approval.id, 'APPROVED')">Approve</button><button (click)="review(approval.id, 'CHANGES_REQUESTED')">Changes requested</button></div>
            }
          </article>
        } @empty { <div class="empty">No pending approvals.</div> }
      </div>
    </div>
  `,
  styles: [`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}.list{display:grid;gap:8px}.list article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:12px;display:flex;justify-content:space-between}.list strong,.list small{display:block}.list small{color:#738096;margin-top:3px}.list button{margin-left:6px;border:1px solid #e7ebf2;border-radius:8px;background:#fff;padding:8px}.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`],
})
export class ApprovalsPageComponent {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private readonly scope = inject(ProjectScopeService);
  readonly context = inject(ChannelContextService);
  readonly approvals = signal<Approval[]>([]);
  readonly project = signal<{ id: string; title: string; scriptId: string | null } | null>(null);
  readonly error = signal('');
  private version = 0;
  private scriptId: string | null = null;

  constructor() {
    effect(onCleanup => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      const params = this.params();
      const version = ++this.version;
      this.approvals.set([]);
      this.project.set(null);
      this.error.set('');
      this.scriptId = null;
      const projectId = params.get('projectId');
      if (!channelId) {
        if (projectId) this.error.set('Select a channel to open the video project.');
        else {
          this.scriptId = params.get('scriptId');
          this.load(null, version);
        }
        return;
      }
      const subscription = this.scope.resolve(channelId, projectId).subscribe({
        next: project => {
          if (this.version !== version) return;
          this.project.set(project);
          this.scriptId = projectId ? project?.scriptId ?? null : params.get('scriptId');
          if (projectId && !this.scriptId) return;
          this.load(channelId, version);
        },
        error: () => { if (this.version === version) this.error.set('The video project is not available in this channel.'); },
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  private load(channelId: string | null, version: number): void {
    const scriptId = this.scriptId;
    this.http.get<Approval[]>(
      `http://localhost:3000/api/v1/approvals?status=PENDING${channelId ? `&channelId=${encodeURIComponent(channelId)}` : ''}`,
      { withCredentials: true },
    ).subscribe({
      next: approvals => {
        if (this.version === version) this.approvals.set(scriptId
          ? approvals.filter(approval => approval.entityType === 'SCRIPT' && approval.entityId === scriptId) : approvals);
      },
      error: () => { if (this.version === version) this.error.set('Could not load approvals.'); },
    });
  }

  review(id: string, status: 'APPROVED' | 'CHANGES_REQUESTED'): void {
    const channelId = this.context.selectedChannelId();
    const version = this.version;
    this.http.post(`http://localhost:3000/api/v1/approvals/${id}/review`, { status }, {
      withCredentials: true, headers: new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() }),
    }).subscribe({
      next: () => { if (this.version === version) this.load(channelId, version); },
      error: error => { if (this.version === version) this.error.set(error.error?.message ?? 'Could not review approval.'); },
    });
  }
}
