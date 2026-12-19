import { Injectable, signal } from '@angular/core';

export interface ChannelSummary {
  id: string;
  name: string;
  language: string;
  niche: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}

@Injectable({ providedIn: 'root' })
export class ChannelContextService {
  readonly channels = signal<ChannelSummary[]>([]);
  readonly selectedChannelId = signal('');
  readonly channelVersion = signal(0);
  readonly csrfToken = signal('');

  setChannels(channels: ChannelSummary[]): void {
    this.channels.set(channels);
    const saved = localStorage.getItem('ai_creator_selected_channel');
    const selected = channels.find((channel) => channel.id === saved) ?? channels[0];
    this.selectedChannelId.set(selected?.id ?? '');
  }

  selectChannel(channelId: string): void {
    this.selectedChannelId.set(channelId);
    localStorage.setItem('ai_creator_selected_channel', channelId);
    this.channelVersion.update((value) => value + 1);
  }

  setCsrfToken(token: string): void {
    this.csrfToken.set(token);
  }

  selectedChannel(): ChannelSummary | undefined {
    return this.channels().find((channel) => channel.id === this.selectedChannelId());
  }
}
