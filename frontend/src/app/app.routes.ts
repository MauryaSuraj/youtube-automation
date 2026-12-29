import { Routes } from '@angular/router';
import { channelWorkspaceGuard, legacyWorkspaceGuard } from './channel-workspace.guard';

const workspace: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: 'dashboard', loadComponent: () => import('./pages/dashboard-page.component').then(m => m.DashboardPageComponent) },
  { path: 'video-projects', loadComponent: () => import('./pages/video-projects-page.component').then(m => m.VideoProjectsPageComponent) },
  { path: 'episode', loadComponent: () => import('./pages/episode-page.component').then(m => m.EpisodePageComponent) },
  { path: 'research', loadComponent: () => import('./pages/research-page.component').then(m => m.ResearchPageComponent) },
  { path: 'calendar', loadComponent: () => import('./pages/calendar-page.component').then(m => m.CalendarPageComponent) },
  { path: 'studio', loadComponent: () => import('./pages/studio-page.component').then(m => m.StudioPageComponent) },
  { path: 'voice-studio', loadComponent: () => import('./pages/voice-studio-page.component').then(m => m.VoiceStudioPageComponent) },
  { path: 'characters', loadComponent: () => import('./pages/characters-page.component').then(m => m.CharactersPageComponent) },
  { path: 'render-settings', loadComponent: () => import('./pages/render-settings-page.component').then(m => m.RenderSettingsPageComponent) },
  { path: 'production', loadComponent: () => import('./pages/production-page.component').then(m => m.ProductionPageComponent) },
  { path: 'media', loadComponent: () => import('./pages/media-page.component').then(m => m.MediaPageComponent) },
  { path: 'approvals', loadComponent: () => import('./pages/approvals-page.component').then(m => m.ApprovalsPageComponent) },
  { path: 'publishing', loadComponent: () => import('./pages/publishing-page.component').then(m => m.PublishingPageComponent) },
  { path: 'analytics', loadComponent: () => import('./pages/analytics-page.component').then(m => m.AnalyticsPageComponent) },
  { path: 'media-cleanup', loadComponent: () => import('./pages/media-cleanup-page.component').then(m => m.MediaCleanupPageComponent) },
  { path: 'cleanup', loadComponent: () => import('./pages/cleanup-page.component').then(m => m.CleanupPageComponent) },
  { path: 'automation', loadComponent: () => import('./pages/automation-page.component').then(m => m.AutomationPageComponent) },
];
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'channels' },
  { path: 'channels', pathMatch: 'full', loadComponent: () => import('./pages/channels-page.component').then(m => m.ChannelsPageComponent) },
  { path: 'channels/:channelId', canActivate: [channelWorkspaceGuard], runGuardsAndResolvers: 'paramsChange', children: workspace },
  { path: 'providers', loadComponent: () => import('./pages/providers-page.component').then(m => m.ProvidersPageComponent) },
  ...workspace.filter(r => !!r.path).map(r => ({path:r.path!,canActivate:[legacyWorkspaceGuard],loadComponent:r.loadComponent})),
  { path: 'settings', redirectTo: 'automation', pathMatch: 'full' },
  { path: '**', redirectTo: 'channels' },
];
