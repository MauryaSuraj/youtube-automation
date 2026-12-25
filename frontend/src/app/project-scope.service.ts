import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable, of, tap } from 'rxjs';
import { VideoProjectContextService } from './video-project-context.service';

interface ProjectScope {
  id: string;
  title: string;
  scriptId: string | null;
  script?: { productionMode?: string; version: number; status: string } | null;
  scenes?: Array<{ id: string; revision: string; sceneNumber: number; title: string; durationSeconds: number; animationDirection?: string; videoApproved: boolean }>;
}

@Injectable({ providedIn: 'root' })
export class ProjectScopeService {
  private readonly http = inject(HttpClient);
  private readonly context = inject(VideoProjectContextService);

  resolve(channelId: string, projectId: string | null): Observable<ProjectScope | null> {
    if (!projectId) return of(null);
    return this.http.get<ProjectScope>(
      `http://localhost:3000/api/v1/channels/${channelId}/video-projects/${encodeURIComponent(projectId)}`,
      { withCredentials: true },
    ).pipe(tap(project => this.context.select(channelId, project.id, project.title)));
  }
}
