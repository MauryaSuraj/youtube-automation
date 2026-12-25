import { Component, inject, OnInit, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ChannelContextService } from './channel-context.service';
import { VideoProjectContextService } from './video-project-context.service';

interface AuthStatus {
  ownerConfigured: boolean;
}

interface AuthResponse {
  csrfToken: string;
}

interface Channel {
  id: string;
  name: string;
  language: string;
  niche: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ReactiveFormsModule, RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    @if (authenticated()) {
      <div class="app-shell">
        <aside class="sidebar">
          <a class="brand" routerLink="/dashboard">
            <div class="brand-mark">AI</div>
            <div><strong>AI Creator</strong><span>Production studio</span></div>
          </a>

          <nav>
            <a routerLink="/dashboard" routerLinkActive="active"><span>⌂</span>Dashboard</a>
            <a routerLink="/channels" routerLinkActive="active"><span>▦</span>My Channels</a>
            <a routerLink="/video-projects" routerLinkActive="active"><span>▤</span>Video Projects</a>
            <a routerLink="/research" routerLinkActive="active"><span>◎</span>Research & Ideas</a>
            <a routerLink="/calendar" routerLinkActive="active"><span>▣</span>Content Calendar</a>
            <a routerLink="/studio" routerLinkActive="active"><span>✦</span>AI Studio</a>
            <a routerLink="/characters" routerLinkActive="active"><span>♟</span>Character Studio</a>
            <a routerLink="/production" routerLinkActive="active"><span>▶</span>Video Production</a>
            <a routerLink="/media" routerLinkActive="active"><span>▧</span>Media Library</a>
            <a routerLink="/approvals" routerLinkActive="active"><span>✓</span>Approvals</a>
            <a routerLink="/publishing" routerLinkActive="active"><span>↗</span>Publishing</a>
            <a routerLink="/analytics" routerLinkActive="active"><span>▥</span>Analytics</a>
            <a routerLink="/providers" routerLinkActive="active"><span>⚙</span>AI Models</a>
            <a routerLink="/automation" routerLinkActive="active"><span>⚙</span>Channel Automation</a>
          </nav>
        </aside>

        <main>
          <header class="topbar">
            <label class="channel-select">
              <span>Active channel</span>
              <select [value]="context.selectedChannelId()"
                (change)="selectChannel($any($event.target).value)">
                @if (!context.channels().length) {
                  <option value="">No channels</option>
                }
                @for (channel of context.channels(); track channel.id) {
                  <option [value]="channel.id">{{ channel.name }}</option>
                }
              </select>
            </label>
            @if (projectContext.selection(); as project) {
              @if (project.channelId === context.selectedChannelId()) {
                <a class="project-return" routerLink="/video-projects" [queryParams]="{ projectId: project.projectId }">
                  Back to {{ project.title }}
                </a>
              }
            }
            <button class="owner-button" type="button"><span>OM</span><div><strong>Owner</strong><small>Administrator</small></div></button>
          </header>
          <router-outlet />
        </main>
      </div>
    } @else {
      <main class="login-page">
        <section class="login-card">
          <div class="brand login-brand">
            <div class="brand-mark">AI</div>
            <div><strong>AI Creator</strong><span>Private production studio</span></div>
          </div>
          @if (!ownerConfigured()) {
            <form [formGroup]="setupForm" (ngSubmit)="setupOwner()">
              <p class="eyebrow">FIRST TIME</p><h1>Set up your owner account</h1>
              <label><span>Name</span><input formControlName="name"></label>
              <label><span>Email</span><input formControlName="email" type="email"></label>
              <label><span>Password</span><input formControlName="password" type="password"></label>
              <button class="primary-button" [disabled]="setupForm.invalid">Set up owner</button>
            </form>
          }
          <form [formGroup]="loginForm" (ngSubmit)="login()">
            <p class="eyebrow">WELCOME BACK</p><h1>Sign in</h1>
            <label><span>Email</span><input formControlName="email" type="email"></label>
            <label><span>Password</span><input formControlName="password" type="password"></label>
            @if (authError()) { <p class="form-error">{{ authError() }}</p> }
            <button class="primary-button" [disabled]="loginForm.invalid">Sign in</button>
          </form>
        </section>
      </main>
    }
  `,
  styles: [`
    :host { --ink:#172033; --muted:#738096; --line:#e7ebf2; display:block; min-height:100vh;
      color:var(--ink); background:#f4f6fa; font-family:Inter,Segoe UI,Arial,sans-serif; }
    * { box-sizing:border-box }
    a { color:inherit;text-decoration:none }
    button,select,input,textarea { font:inherit }
    .app-shell { min-height:100vh;display:grid;grid-template-columns:232px minmax(0,1fr) }
    .sidebar { position:fixed;width:232px;height:100vh;background:#111827;color:#fff;padding:24px 16px;overflow:auto }
    .brand { display:flex;align-items:center;gap:11px;margin-bottom:28px }
    .brand-mark { width:40px;height:40px;border-radius:11px;background:linear-gradient(135deg,#7c6cff,#4f46e5);
      display:grid;place-items:center;font-weight:800 }
    .brand strong,.brand span { display:block }.brand span{color:#98a4b7;font-size:11px;margin-top:3px}
    nav { display:grid;gap:4px }
    nav a { display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;color:#abb5c7;font-size:13px }
    nav a span { width:18px;text-align:center } nav a.active,nav a:hover { background:#232b3b;color:#fff }
    main { grid-column:2;min-width:0 }
    .topbar { height:74px;background:#fff;border-bottom:1px solid var(--line);padding:12px 32px;
      display:flex;justify-content:flex-end;align-items:center;gap:12px }
    .channel-select { display:grid;gap:3px;color:var(--muted);font-size:10px;margin-right:auto }
    .channel-select select { min-width:220px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;color:var(--ink) }
    .project-return { color:#6258c9;font-size:12px;margin-right:16px }
    .owner-button { border:1px solid var(--line);background:#fff;border-radius:10px;padding:6px 10px 6px 6px;
      display:flex;align-items:center;gap:8px }.owner-button>span{width:34px;height:34px;border-radius:8px;background:#eef0ff;display:grid;place-items:center}
    .owner-button strong,.owner-button small{display:block;text-align:left}.owner-button small{color:var(--muted)}
    .login-page{min-height:100vh;display:grid;place-items:center;grid-column:1/-1}
    .login-card{width:min(420px,calc(100% - 32px));background:#fff;border:1px solid var(--line);border-radius:16px;padding:28px}
    .login-brand{margin-bottom:28px}.login-card h1{font-size:23px;margin:0 0 20px}
    .login-card form{display:grid;gap:12px}.login-card label{display:grid;gap:6px;font-size:12px;color:var(--muted)}
    .login-card input{padding:11px;border:1px solid var(--line);border-radius:8px}
    .primary-button{border:0;border-radius:9px;background:#6558dc;color:#fff;padding:12px;font-weight:700}
    .primary-button:disabled{opacity:.55}.eyebrow{margin:0 0 6px;color:#8b95a6;font-size:10px;letter-spacing:1.4px;font-weight:800}
    .form-error{color:#c64444;background:#fff1f1;padding:9px;border-radius:8px}
    @media(max-width:980px){.app-shell{grid-template-columns:190px minmax(0,1fr)}.sidebar{width:190px}}
    @media(max-width:680px){.app-shell{display:block}.sidebar{position:static;width:100%;height:auto}.sidebar nav{display:grid;grid-template-columns:1fr 1fr}
      main{grid-column:1}.topbar{padding:10px}.channel-select select{min-width:150px}.owner-button div{display:none}}
  `],
})
export class AppComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly formBuilder = inject(FormBuilder);
  readonly context = inject(ChannelContextService);
  readonly projectContext = inject(VideoProjectContextService);
  readonly authenticated = signal(false);
  readonly ownerConfigured = signal(false);
  readonly authError = signal('');
  readonly apiUrl = 'http://localhost:3000/api/v1';

  readonly setupForm = this.formBuilder.nonNullable.group({
    name: ['', [Validators.required]],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(12)]],
  });
  readonly loginForm = this.formBuilder.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  ngOnInit(): void {
    this.http.get<AuthStatus>(`${this.apiUrl}/auth/status`, { withCredentials: true }).subscribe({
      next: (status) => this.ownerConfigured.set(status.ownerConfigured),
    });
    this.http.get<{ id: string }>(`${this.apiUrl}/auth/me`, { withCredentials: true }).subscribe({
      next: () => this.restoreSession(),
    });
  }

  setupOwner(): void {
    this.http.post<AuthResponse>(`${this.apiUrl}/auth/setup`, this.setupForm.getRawValue(), { withCredentials: true }).subscribe({
      next: (response) => this.startSession(response),
      error: (error: { status?: number }) => {
        if (error.status === 409) this.ownerConfigured.set(true);
        this.authError.set(error.status === 409 ? 'Owner already configured. Use login.' : 'Setup failed.');
      },
    });
  }

  login(): void {
    this.http.post<AuthResponse>(`${this.apiUrl}/auth/login`, this.loginForm.getRawValue(), { withCredentials: true }).subscribe({
      next: (response) => this.startSession(response),
      error: (error: { status?: number }) =>
        this.authError.set(error.status === 401 ? 'Invalid email or password.' : 'Login failed.'),
    });
  }

  selectChannel(channelId: string): void {
    this.context.selectChannel(channelId);
  }

  private startSession(response: AuthResponse): void {
    this.context.setCsrfToken(response.csrfToken);
    this.authenticated.set(true);
    this.loadChannels();
  }

  private restoreSession(): void {
    const csrfCookie = document.cookie.split('; ').find((cookie) => cookie.startsWith('ai_creator_csrf='));
    if (csrfCookie) this.context.setCsrfToken(decodeURIComponent(csrfCookie.split('=')[1]));
    this.authenticated.set(true);
    this.loadChannels();
  }

  private loadChannels(): void {
    this.http.get<Channel[]>(`${this.apiUrl}/channels`, { withCredentials: true }).subscribe({
      next: (channels) => this.context.setChannels(channels),
    });
  }

  csrfHeaders(): HttpHeaders {
    return new HttpHeaders({ 'X-CSRF-Token': this.context.csrfToken() });
  }
}
