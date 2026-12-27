import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, NavigationEnd, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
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
      <div class="app-shell" [class.nav-collapsed]="!menuOpen()">
        <aside class="sidebar">
          <a class="brand" routerLink="/channels">
            <div class="brand-mark">AI</div>
            <div><strong>AI Creator</strong><span>Production studio</span></div>
          </a>

          <nav aria-label="Main navigation">
            <span class="nav-label">WORKSPACE</span>
            <a routerLink="/channels" routerLinkActive="active" [routerLinkActiveOptions]="{exact:true}" (click)="closeMobile()"><span class="nav-symbol">▦</span>My Channels</a>
            @if(workspaceId(); as id){
              <a class="workspace-name" [routerLink]="['/channels',id,'dashboard']"><span class="channel-avatar">{{context.selectedChannel()?.name?.slice(0,1)}}</span><div><strong>{{context.selectedChannel()?.name}}</strong><small>Channel workspace</small></div></a>
              @for(group of navGroups;track group.label){
                <span class="nav-label">{{group.label}}</span>
                @for(item of group.items;track item.path){
                  <a [routerLink]="['/channels',id,item.path]" routerLinkActive="active" (click)="closeMobile()"><span class="nav-symbol">{{item.icon}}</span>{{item.label}}</a>
                }
              }
            }
            <span class="nav-label">SYSTEM</span>
            <a routerLink="/providers" routerLinkActive="active" (click)="closeMobile()"><span class="nav-symbol">⚙</span>Models & Providers</a>
          </nav>
        </aside>

        <main>
          <header class="topbar">
            <button class="menu-toggle" type="button" aria-label="Toggle navigation" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">☰</button>
            <div class="breadcrumb"><a routerLink="/channels">Channels</a>@if(workspaceId()){<span>/</span><strong>{{context.selectedChannel()?.name}}</strong>}</div>
            <label class="channel-select">
              <span>Switch channel</span>
              <select [value]="workspaceId()||''"
                (change)="selectChannel($any($event.target).value)">
                <option value="">Choose channel</option>
                @for (channel of context.channels(); track channel.id) {
                  <option [value]="channel.id">{{ channel.name }}</option>
                }
              </select>
            </label>
            @if (projectContext.selection(); as project) {
              @if (project.channelId === workspaceId()) {
                <a class="project-return" [routerLink]="['/channels',project.channelId,'video-projects']" [queryParams]="{ projectId: project.projectId }">
                  Back to {{ project.title }}
                </a>
              }
            }
            <div class="owner-button"><span>OM</span><div><strong>Owner</strong><small>Private studio</small></div></div>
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
    :host { --ink:#182d3e; --muted:#64758b; --line:#e2e9f0; display:block; min-height:100vh;
      color:var(--ink); background:#f0f4f7; font-family:Inter,Segoe UI,Arial,sans-serif; }
    * { box-sizing:border-box }
    a { color:inherit;text-decoration:none }
    button,select,input,textarea { font:inherit }
    .app-shell { min-height:100vh;display:grid;grid-template-columns:248px minmax(0,1fr) }
    .app-shell.nav-collapsed{grid-template-columns:0 minmax(0,1fr)}.nav-collapsed .sidebar{display:none}
    .sidebar { position:sticky;top:0;width:248px;height:100vh;background:#fff;color:var(--ink);padding:26px 18px;overflow:auto;border-right:1px solid var(--line) }
    .brand { display:flex;align-items:center;gap:11px;margin-bottom:26px }
    .brand-mark { width:40px;height:40px;border-radius:12px;background:linear-gradient(145deg,#007f80,#0f4872);color:white;display:grid;place-items:center;font-weight:800 }
    .brand strong,.brand span { display:block }.brand span{color:var(--muted);font-size:11px;margin-top:3px}
    nav { display:grid;gap:4px }.nav-label{font-size:10px;letter-spacing:.9px;font-weight:750;color:#718195;margin:17px 8px 5px}
    nav a { display:flex;align-items:center;gap:10px;padding:10px 11px;border-radius:8px;color:#485d72;font-size:13px;font-weight:550 }
    nav a .nav-symbol{font-size:17px;width:20px;text-align:center;color:#516e85}
    nav a.active,nav a:hover { background:#e8f4f2;color:#086f72 }nav a.active{box-shadow:inset 3px 0 #0d8884}
    nav .workspace-name{background:#f0f4f7;min-width:0;margin-top:8px;padding:12px 9px}
    .workspace-name div{min-width:0}.workspace-name strong,.workspace-name small{display:block;overflow-wrap:anywhere}.workspace-name small{font-size:10px;color:var(--muted);margin-top:3px}
    .channel-avatar{width:31px;height:31px;flex-shrink:0;background:#d7ebe8;border-radius:9px;display:grid;place-items:center;font-weight:750;color:#0d7474}
    main { grid-column:2;min-width:0 }
    .topbar { min-height:72px;background:#fff;border-bottom:1px solid var(--line);padding:12px 24px;display:flex;align-items:center;gap:16px;flex-wrap:wrap;position:sticky;top:0;z-index:10 }
    .menu-toggle{background:#f0f4f7;border:0;border-radius:9px;width:38px;height:38px;cursor:pointer;color:#34536a;font-size:20px}
    .breadcrumb{display:flex;gap:8px;align-items:center;flex:1;font-size:13px;color:var(--muted);min-width:120px}.breadcrumb strong{color:var(--ink)}
    .channel-select { display:grid;gap:3px;color:var(--muted);font-size:10px }
    .channel-select select { min-width:180px;max-width:240px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;color:var(--ink);background:#f9fbfc }
    .project-return { color:#087978;font-size:12px;max-width:190px;overflow-wrap:anywhere }
    .owner-button { border-left:1px solid var(--line);padding:4px 0 4px 12px;display:flex;align-items:center;gap:8px }.owner-button>span{width:34px;height:34px;border-radius:50%;background:#e1eeef;display:grid;place-items:center;color:#0b6f73;font-size:12px;font-weight:700}
    .owner-button strong,.owner-button small{display:block;text-align:left}.owner-button small{color:var(--muted)}
    .login-page{min-height:100vh;display:grid;place-items:center;grid-column:1/-1}
    .login-card{width:min(420px,calc(100% - 32px));background:#fff;border:1px solid var(--line);border-radius:16px;padding:28px}
    .login-brand{margin-bottom:28px}.login-card h1{font-size:23px;margin:0 0 20px}
    .login-card form{display:grid;gap:12px}.login-card label{display:grid;gap:6px;font-size:12px;color:var(--muted)}
    .login-card input{padding:11px;border:1px solid var(--line);border-radius:8px}
    .primary-button{border:0;border-radius:9px;background:#6558dc;color:#fff;padding:12px;font-weight:700}
    .primary-button:disabled{opacity:.55}.eyebrow{margin:0 0 6px;color:#8b95a6;font-size:10px;letter-spacing:1.4px;font-weight:800}
    .form-error{color:#c64444;background:#fff1f1;padding:9px;border-radius:8px}
    @media(max-width:980px){.app-shell{grid-template-columns:220px minmax(0,1fr)}.sidebar{width:220px;padding:20px 12px}.topbar{padding:12px 16px}.owner-button div{display:none}}
    @media(max-width:700px){.app-shell{display:block}.sidebar{position:static;width:100%;height:auto}.sidebar nav{grid-template-columns:1fr 1fr}.sidebar .nav-label,.sidebar .workspace-name{grid-column:1/-1}.topbar{gap:10px}.breadcrumb{min-width:90px}.channel-select select{min-width:126px;max-width:180px}.owner-button{display:none}.project-return{max-width:none}}
  `],
})
export class AppComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router=inject(Router);
  readonly menuOpen=signal(typeof window==='undefined'||window.innerWidth>700);
  readonly currentUrl=signal(this.router.url);
  readonly workspaceId=computed(()=>{const path=this.currentUrl().split('?')[0].split('/');return path[1]==='channels'&&path[2]&&this.context.channels().some(c=>c.id===path[2])?path[2]:'';});
  readonly navGroups=[
    {label:'PLAN',items:[{path:'dashboard',label:'Overview',icon:'⌂'},{path:'research',label:'Research & Ideas',icon:'◎'},{path:'calendar',label:'Content Calendar',icon:'▣'}]},
    {label:'CREATE',items:[{path:'video-projects',label:'Video Projects',icon:'▤'},{path:'studio',label:'Script Studio',icon:'✦'},{path:'characters',label:'Character Studio',icon:'♟'},{path:'voice-studio',label:'Animation & Voice',icon:'♫'},{path:'media',label:'Media Library',icon:'▧'},{path:'production',label:'Render Studio',icon:'▶'},{path:'render-settings',label:'Music & Editing',icon:'◉'}]},
    {label:'REVIEW & PUBLISH',items:[{path:'approvals',label:'Approvals',icon:'✓'},{path:'publishing',label:'SEO & Publishing',icon:'↗'},{path:'analytics',label:'Analytics',icon:'▥'},{path:'automation',label:'Automation',icon:'⚡'}]},
    {label:'MAINTENANCE',items:[{path:'cleanup',label:'Channel Cleanup',icon:'⌫'},{path:'media-cleanup',label:'Media Cleanup',icon:'▧'}]},
  ];
  closeMobile(){if(window.innerWidth<=700)this.menuOpen.set(false)}
  constructor(){this.router.events.subscribe(event=>{if(event instanceof NavigationEnd)this.currentUrl.set(event.urlAfterRedirects)})}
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
    void this.router.navigate(channelId?['/channels',channelId,'dashboard']:['/channels']);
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
