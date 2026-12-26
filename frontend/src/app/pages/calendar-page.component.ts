import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';

interface Item {
  id: string;
  title: string;
  plannedDate: string;
  status: string;
  videoProjectId: string | null;
}

@Component({
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <header><p>CHANNEL CALENDAR</p><h1>Content Calendar</h1><a [routerLink]="['/channels',context.selectedChannelId(),'automation']">Manage automatic schedule</a></header>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <div class="list">
        @for (item of items(); track item.id) {
          <article>
            <strong>{{ item.title }}</strong><small>{{ item.plannedDate }}</small><span>{{ statusLabel(item.status) }}</span>
            @if (item.videoProjectId) {
              <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ projectId: item.videoProjectId }">Open video project</a>
            } @else {
              <a [routerLink]="['/channels',context.selectedChannelId(),'video-projects']" [queryParams]="{ calendarId: item.id }">Create video project</a>
            }
          </article>
        } @empty { <div class="empty">No planned content for this channel.</div> }
      </div>
    </div>
  `,
  styles: [`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}.list{display:grid;gap:8px}.list article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:14px;display:grid}.list small{color:#738096;margin:4px 0}.list span{font-size:10px;color:#6558dc}.empty{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`],
})
export class CalendarPageComponent {
  private readonly http = inject(HttpClient);
  readonly context = inject(ChannelContextService);
  readonly items = signal<Item[]>([]);
  readonly error = signal('');

  constructor() {
    effect(onCleanup => {
      this.context.channelVersion();
      const channelId = this.context.selectedChannelId();
      this.items.set([]);
      this.error.set('');
      if (!channelId) return;
      const subscription = this.http.get<Item[]>(
        `http://localhost:3000/api/v1/channels/${channelId}/calendar`, { withCredentials: true },
      ).subscribe({
        next: items => { if (this.context.selectedChannelId() === channelId) this.items.set(items); },
        error: () => { if (this.context.selectedChannelId() === channelId) this.error.set('Could not load the content calendar.'); },
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  statusLabel(status: string): string {
    const labels: Record<string, string> = { PLANNED: 'Planned', APPROVED: 'Approved', IN_PRODUCTION: 'In production', SCHEDULED: 'Scheduled on YouTube', PUBLISHED: 'Published', CANCELLED: 'Cancelled' };
    return labels[status] ?? 'Unknown';
  }
}
