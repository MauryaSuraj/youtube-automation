import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { reportFields,retentionFields,secondsFromDuration,AudienceReportSchema } from './audience-insights';
import { decryptSecret, encryptSecret } from './secret-box';

const API = 'https://www.googleapis.com/youtube/v3';
const TOKEN = 'https://oauth2.googleapis.com/token';
const digest = (v: string) => createHash('sha256').update(v).digest('hex');
export interface YoutubeVideo {
  id: string;
  snippet?: { channelId?: string; title?: string; publishedAt?: string };
  status?: { privacyStatus?: string; publishAt?: string; uploadStatus?: string };
  statistics?: Record<string, string>;
  contentDetails?: {duration?:string};
}
@Injectable()
export class YoutubeService {
  constructor(private readonly prisma: PrismaService) {}
  private config() {
    const clientId = process.env.YOUTUBE_CLIENT_ID, secret = process.env.YOUTUBE_CLIENT_SECRET,
      redirect = process.env.YOUTUBE_REDIRECT_URI ?? 'http://localhost:3000/api/v1/youtube/oauth/callback';
    if (!clientId || !secret) throw new ServiceUnavailableException('Configure your Google OAuth client ID and secret');
    return { clientId, secret, redirect };
  }
  async start(ownerId: string, channelId: string) {
    const channel = await this.prisma.channel.findFirst({ where: { id: channelId, ownerId } });
    if (!channel) throw new NotFoundException('Channel not found');
    const { clientId, redirect } = this.config();
    const state = randomBytes(32).toString('base64url'), verifier = randomBytes(48).toString('base64url');
    const stateHash = digest(state);
    await this.prisma.youtubeOAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.prisma.youtubeOAuthState.create({ data: { stateHash, ownerId, channelId,
      verifierEncrypted: encryptSecret(verifier, stateHash), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly',
      access_type: 'offline', prompt: 'consent', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') });
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + params };
  }
  async finish(ownerId: string, state: string, code: string) {
    if (!state || !code || state.length > 128 || code.length > 4096) throw new BadRequestException('Invalid OAuth callback');
    const stateHash = digest(state);
    const row = await this.prisma.$transaction(async tx => {
      const pending = await tx.youtubeOAuthState.findFirst({ where: { stateHash, ownerId, expiresAt: { gt: new Date() } } });
      if (!pending) throw new BadRequestException('OAuth request expired or already used');
      await tx.youtubeOAuthState.delete({ where: { stateHash } });
      return pending;
    });
    const { clientId, secret, redirect } = this.config();
    const token = await this.token({ client_id: clientId, client_secret: secret, redirect_uri: redirect,
      code, code_verifier: decryptSecret(row.verifierEncrypted, stateHash), grant_type: 'authorization_code' });
    if (!token.refresh_token) throw new ServiceUnavailableException('Google did not return an offline refresh token; reconnect with consent');
    const actual = await this.identity(token.access_token);
    await this.prisma.$transaction(async tx => {
      const channel = await tx.channel.findFirst({ where: { id: row.channelId, ownerId } });
      if (!channel) throw new NotFoundException('Channel missing');
      if (channel.youtubeChannelId && channel.youtubeChannelId !== actual.id) throw new ConflictException('Google account selected a different YouTube channel');
      const other = await tx.youtubeConnection.findFirst({ where: { youtubeChannelId: actual.id, channelId: { not: row.channelId } } });
      if (other) throw new ConflictException('This YouTube channel is connected to another local channel');
      await tx.youtubeConnection.upsert({ where: { channelId: row.channelId },
        create: { channelId: row.channelId, youtubeChannelId: actual.id, channelTitle: actual.title,
          refreshTokenEncrypted: encryptSecret(token.refresh_token!, row.channelId) },
        update: { youtubeChannelId: actual.id, channelTitle: actual.title,
          refreshTokenEncrypted: encryptSecret(token.refresh_token!, row.channelId) } });
      await tx.channel.update({ where: { id: row.channelId }, data: { youtubeChannelId: actual.id } });
    });
    return { channelId: row.channelId };
  }
  async connection(ownerId: string, channelId: string) {
    const channel = await this.prisma.channel.findFirst({ where: { id: channelId, ownerId },
      select: { youtubeConnection: { select: { youtubeChannelId: true, channelTitle: true, updatedAt: true } } } });
    if (!channel) throw new NotFoundException('Channel not found');
    return { configured: Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET && /^[a-f0-9]{64}$/i.test(process.env.YOUTUBE_TOKEN_KEY ?? '')),
      connection: channel.youtubeConnection };
  }
  async disconnect(ownerId: string, channelId: string) {
    await this.connection(ownerId, channelId);
    const active = await this.prisma.projectPublication.count({ where: { project: { ownerId, channelId }, status: { in: ['QUEUED','UPLOADING'] } } });
    if (active) throw new ConflictException('Wait for active uploads before disconnecting');
    await this.prisma.youtubeConnection.deleteMany({ where: { channelId } });
    return { disconnected: true };
  }
  async access(ownerId: string, channelId: string) {
    const row = await this.prisma.youtubeConnection.findFirst({ where: { channelId, channel: { ownerId } } });
    if (!row) throw new ServiceUnavailableException('Connect this YouTube channel first');
    const { clientId, secret } = this.config();
    const token = await this.token({ client_id: clientId, client_secret: secret,
      refresh_token: decryptSecret(row.refreshTokenEncrypted, channelId), grant_type: 'refresh_token' });
    const actual = await this.identity(token.access_token);
    if (actual.id !== row.youtubeChannelId) throw new ConflictException('OAuth token refers to a different YouTube channel');
    return { token: token.access_token, youtubeChannelId: actual.id };
  }
  async getVideo(token: string, id: string): Promise<YoutubeVideo | undefined> {
    const data = await this.json<{ items?: YoutubeVideo[] }>(API + '/videos?' + new URLSearchParams({ part: 'snippet,status,statistics,contentDetails', id }), token);
    return data.items?.[0];
  }
  async audience(token:string,video:YoutubeVideo,startDate:string,endDate:string){
    const common={ids:'channel==MINE',startDate,endDate,filters:'video=='+video.id};
    const query=(params:Record<string,string>)=>'https://youtubeanalytics.googleapis.com/v2/reports?'+new URLSearchParams({...common,...params});
    type Table={columnHeaders?:{name:string}[];rows?:unknown[][]};
    const metrics=await this.json<Table>(query({metrics:'averageViewDuration,averageViewPercentage,estimatedMinutesWatched'}),token);
    let curve:ReturnType<typeof retentionFields>={retention:[]},retentionUnavailable=false;
    try{curve=retentionFields(await this.json<Table>(query({metrics:'audienceWatchRatio',dimensions:'elapsedVideoTimeRatio'}),token),secondsFromDuration(video.contentDetails?.duration));}
    catch{retentionUnavailable=true;}
    return AudienceReportSchema.parse({source:'youtube-analytics',observedAt:new Date().toISOString(),startDate,endDate,...reportFields(metrics),...curve,retentionUnavailable});
  }
  async json<T>(url: string, token: string): Promise<T> {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new ServiceUnavailableException('YouTube API responded with HTTP ' + res.status);
    return await res.json() as T;
  }
  private async identity(token: string) {
    const response = await this.json<{ items?: Array<{ id: string; snippet?: { title?: string } }> }>(
      API + '/channels?part=id,snippet&mine=true', token);
    if (response.items?.length !== 1 || !response.items[0].id) throw new ConflictException('Authorize exactly one YouTube channel');
    return { id: response.items[0].id, title: response.items[0].snippet?.title ?? 'YouTube channel' };
  }
  private async token(params: Record<string,string>) {
    const result = await fetch(TOKEN, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(30_000) });
    if (!result.ok) throw new ServiceUnavailableException('Google OAuth exchange failed (HTTP ' + result.status + ')');
    const payload = await result.json() as { access_token?: string; refresh_token?: string };
    if (!payload.access_token) throw new ServiceUnavailableException('Google did not return an access token');
    return { ...payload, access_token: payload.access_token };
  }
}
