import { Component, inject, OnInit, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { ChannelContextService } from '../channel-context.service';

@Component({
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <header><p>OVERVIEW</p><h1>Dashboard</h1></header>
      @if (context.selectedChannel(); as channel) {
        <div class="channel-banner"><span>{{ channel.name }}</span><small>{{ channel.language }} · {{ channel.niche || 'No niche set' }}</small></div>
      } @else {
        <div class="notice">Select or create a channel to begin.</div>
      }
      <div class="cards">
        <a routerLink="/automation" class="card"><small>Start here</small><strong>Channel Automation</strong><span>Schedule complete production →</span></a>
        <a routerLink="/video-projects" class="card"><small>Production</small><strong>Video projects</strong><span>Follow each video →</span></a>
        <a routerLink="/publishing" class="card"><small>Publishing</small><strong>SEO &amp; uploads</strong><span>Review or connect YouTube →</span></a>
        <a routerLink="/analytics" class="card"><small>Performance</small><strong>Analytics</strong><span>Refresh YouTube statistics →</span></a>
        <a routerLink="/research" class="card"><small>Research</small><strong>Ideas</strong><span>Discover topics →</span></a>
        <a routerLink="/studio" class="card"><small>AI Studio</small><strong>Scripts</strong><span>Generate content →</span></a>
        <a routerLink="/characters" class="card"><small>Characters</small><strong>Studio</strong><span>Maintain identity →</span></a>
        <a routerLink="/approvals" class="card"><small>Review</small><strong>Approvals</strong><span>Approve work →</span></a>
      </div>
    </div>
  `,
  styles: [`
    .page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;font-weight:800;letter-spacing:1.4px;margin:0 0 5px}
    h1{margin:0 0 22px}.channel-banner{background:#fff;border:1px solid #e7ebf2;border-radius:12px;padding:16px;display:grid;margin-bottom:16px}
    .channel-banner small{color:#738096;margin-top:4px}.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
    .card{background:#fff;border:1px solid #e7ebf2;border-radius:12px;padding:16px;display:grid;color:inherit}
    .card small{color:#738096}.card strong{font-size:18px;margin:6px 0}.card span{color:#6558dc;font-size:12px}
    .notice{background:#fff3d8;border-radius:10px;padding:14px}
  `],
})
export class DashboardPageComponent {
  readonly context = inject(ChannelContextService);
}
