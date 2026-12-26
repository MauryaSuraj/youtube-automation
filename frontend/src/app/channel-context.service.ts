import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { inject, Injectable, signal } from '@angular/core';

export interface ChannelSummary {
  id: string;
  name: string;
  language: string;
  niche: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
}

@Injectable({ providedIn: 'root' })
export class ChannelContextService {
  private readonly http=inject(HttpClient);
  private loaded=false;
  private inflight?:Promise<void>;
  ensureChannels():Promise<void>{
    if(this.loaded)return Promise.resolve();
    if(!this.inflight)this.inflight=firstValueFrom(this.http.get<ChannelSummary[]>('http://localhost:3000/api/v1/channels',{withCredentials:true})).then(channels=>this.setChannels(channels)).finally(()=>{this.inflight=undefined;});
    return this.inflight;
  }
  readonly channels = signal<ChannelSummary[]>([]);
  readonly selectedChannelId = signal('');
  readonly channelVersion = signal(0);
  readonly csrfToken = signal('');

  setChannels(channels: ChannelSummary[]): void {
    this.loaded=true;
    this.channels.set(channels);
    const saved = localStorage.getItem('ai_creator_selected_channel');
    const selected = channels.find((channel) => channel.id === this.selectedChannelId()) ?? channels.find((channel) => channel.id === saved) ?? channels[0];
    this.selectedChannelId.set(selected?.id ?? '');
  }

  selectChannel(channelId: string): void {
    if(!this.channels().some(c=>c.id===channelId))return;
    if(this.selectedChannelId()===channelId)return;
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
