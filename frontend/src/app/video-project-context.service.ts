import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class VideoProjectContextService {
  readonly selection = signal<{ channelId: string; projectId: string; title: string } | null>(null);

  select(channelId: string, projectId: string, title: string): void {
    this.selection.set({ channelId, projectId, title });
  }

  clear(): void {
    this.selection.set(null);
  }
}
