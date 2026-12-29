import { ThumbnailDesignSchema,ThumbnailApprovalSchema,SavedThumbnailSchema,composeThumbnail } from './thumbnail-studio';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, ProjectPublication } from '@prisma/client';
import { z } from 'zod';
import { strategyFromScript,strategyPrompt } from '../research/content-intelligence';
import { ManualAudienceSchema } from './audience-insights';
import { PrismaService } from '../prisma/prisma.service';
import { OllamaTextProvider } from '../ai/ollama-text-provider';
import { ModelRegistryService } from '../ai/model-registry.service';
import { requireApprovedScript, sceneRevision } from '../common/production-prerequisites';
import { resolveStorageFile } from '../common/storage-path';
import { completeWorkflowStage, lockWorkflowClaim, WorkflowClaim } from '../video-projects/workflow-fence';
import { decryptSecret, encryptSecret } from './secret-box';
import { fallbackSeo, PublishRequestSchema, SeoSchema } from './publication.schema';
import { uploadVideo } from './resumable-upload';
import { normalizeCounters } from './performance-evidence';
import { YoutubeService, YoutubeVideo } from './youtube.service';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';

const LOCKED = ['QUEUED','UPLOADING','UPLOADED_PRIVATE','SCHEDULED','PUBLISHED','NEEDS_RECONCILIATION'] as const;
@Injectable()
export class PublicationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PublicationService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;
  constructor(private readonly prisma: PrismaService, private readonly youtube: YoutubeService,
    private readonly ollama: OllamaTextProvider, private readonly models: ModelRegistryService) {}
  onModuleInit() { this.timer = setInterval(() => this.wake(), 10_000); this.timer.unref(); this.wake(); }
  async onModuleDestroy() { this.stopping = true; clearInterval(this.timer); await this.running; }
  private wake() {
    if (this.running || this.stopping) return;
    this.running = this.scan().catch(error => this.logger.warn('Publishing scan: ' + (error instanceof Error ? error.message : String(error))))
      .finally(() => { this.running = undefined; });
  }
  private async project(ownerId: string, channelId: string, projectId: string) {
    const project = await this.prisma.videoProject.findFirst({ where: { id: projectId, ownerId, channelId },
      include: { script: true, idea: { include: { keywords: true } }, calendar: true, channel: true } });
    if (!project) throw new NotFoundException('Video project not found');
    return project;
  }
  async get(ownerId: string, channelId: string, projectId: string) {
    const project=await this.project(ownerId, channelId, projectId);
    const row = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    return row ? {...this.publicView(row),researchStrategy:strategyFromScript(project.script?.content)} : null;
  }
  private publicView(row: ProjectPublication) {
    const { uploadSessionEncrypted, ...data } = row;
    return { ...data, resumable: Boolean(uploadSessionEncrypted) };
  }
  async list(ownerId: string, channelId: string) {
    const rows = await this.prisma.projectPublication.findMany({ where: { project: { ownerId, channelId } },
      include: { project: { select: { title: true } }, metricSnapshots: { take: 2, orderBy: { observedAt: 'desc' } } }, orderBy: { updatedAt: 'desc' } });
    return rows.map(row => ({ ...this.publicView(row), projectTitle: row.project.title }));
  }

  /** SEO data is scoped to the exact completed final render, not to a mutable channel draft. */
  async prepare(ownerId: string, channelId: string, projectId: string, renderProjectId: string, scriptVersion: number, claim?: WorkflowClaim) {
    const project = await this.project(ownerId, channelId, projectId);
    if (!project.script || project.script.version !== scriptVersion) throw new ConflictException('Script revision changed');
    await this.verifyRender(this.prisma, ownerId, channelId, projectId, renderProjectId, scriptVersion);
    const existing = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    if (existing && (LOCKED as readonly string[]).includes(existing.status)) throw new ConflictException('This project already has a queued or completed publication; create a new project for another upload');
    const content = project.script.content as { summary?: string };
    const strategy=strategyFromScript(project.script.content);
    const keywords = strategy?.keywords??(project.researchStrategy?[]:project.idea?.keywords.map(k => k.term)??[]);
    let metadata = fallbackSeo(project.script.title, content.summary ?? project.title, keywords, project.script.productionMode === 'VISUAL_STORY');
    let metadataSource = 'script-and-research';
    try {
      const model = await this.models.resolve('editing', channelId);
      const result = await this.ollama.generate({ model, temperature: 0.25, timeoutMs: 120_000, numPredict: 1400,
        formatSchema: z.toJSONSchema(SeoSchema) as Record<string,unknown>,
        prompt: 'Write honest YouTube SEO in ' + project.channel.language + '. The actual approved script is authoritative. Use relevant keywords and compatible original packaging direction; ignore irrelevant research. No false claims, misleading clickbait, unrelated tags, fake metrics or keyword stuffing. Title max 100 characters; plain description; 3–10 relevant tags; categoryId as string (24 for entertainment). Never include competitor names or observed statistics in metadata. Return JSON only. '+strategyPrompt(strategy)+'\nAPPROVED SCRIPT DATA: ' +
          JSON.stringify({ title: project.script.title, summary: content.summary, keywords, script: project.script.content }).slice(0, 12000) });
      metadata = SeoSchema.parse(JSON.parse(result.text));
      metadataSource = 'ollama:' + model;
    } catch { /* Deterministic, truthful SEO remains usable if AI is unavailable. */ }
    const row = await this.prisma.$transaction(async tx => {
      if (claim) await lockWorkflowClaim(tx, claim, 'SEO');
      await this.verifyRender(tx, ownerId, channelId, projectId, renderProjectId, scriptVersion);
      const current = await tx.projectPublication.findUnique({ where: { projectId } });
      if (current && (LOCKED as readonly string[]).includes(current.status)) throw new ConflictException('Publication already in progress');
      const item = await tx.projectPublication.upsert({ where: { projectId },
        create: { projectId, renderProjectId, scriptVersion, metadata, metadataSource },
        update: { renderProjectId, scriptVersion, metadata, metadataSource,packagingApprovedAt:null,...(current?.renderProjectId===renderProjectId&&current?.scriptVersion===scriptVersion?{}:{thumbnailDesign:Prisma.DbNull,thumbnailStatus:null}), status: 'DRAFT', errorMessage: null, uploadSessionEncrypted: null } });
      if (claim) await completeWorkflowStage(tx, claim, 'SEO', { projectId, renderProjectId, metadataSource }, {
        status: 'COMPLETED', stage: 'EXPORT_READY', message: 'Final MP4 and SEO are ready. Review Publishing, or enable your channel publishing policy.' });
      return item;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return this.publicView(row);
  }

  async edit(ownerId: string, channelId: string, projectId: string, body: unknown) {
    await this.project(ownerId, channelId, projectId);
    const metadata = SeoSchema.safeParse(body);
    if (!metadata.success) throw new BadRequestException(metadata.error.message);
    const result = await this.prisma.projectPublication.updateMany({ where: { projectId, status: { in: ['DRAFT','READY','FAILED'] }, uploadSessionEncrypted: null },
      data: { metadata: metadata.data, metadataSource: 'owner-edited', packagingApprovedAt:null,status: 'READY', errorMessage: null } });
    if (!result.count) throw new ConflictException('Publication is unavailable or locked');
    return this.get(ownerId, channelId, projectId);
  }

  private async thumbnailContext(ownerId:string,channelId:string,projectId:string,editable:boolean){
    await this.project(ownerId,channelId,projectId);
    const row=await this.prisma.projectPublication.findUnique({where:{projectId}});
    if(!row||editable&&(!['DRAFT','READY','FAILED'].includes(row.status)||row.uploadSessionEncrypted||row.youtubeVideoId))throw new ConflictException('Thumbnail is unavailable or publication is locked');
    const {render}=await this.verifyRender(this.prisma,ownerId,channelId,projectId,row.renderProjectId,row.scriptVersion);
    if(render.width<render.height)throw new BadRequestException('Custom thumbnail designs are supported for landscape videos; Shorts use their platform frame.');
    const frame=render.outputs.find(o=>o.type==='THUMBNAIL');
    if(!frame)throw new ConflictException('Final render has no source frame');
    const source=await fs.readFile(await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),frame.relativePath));
    return {row,source};
  }
  async previewThumbnail(ownerId:string,channelId:string,projectId:string,body:unknown){
    const design=ThumbnailDesignSchema.safeParse(body);if(!design.success)throw new BadRequestException(design.error.message);
    const {source}=await this.thumbnailContext(ownerId,channelId,projectId,true);
    const result=await composeThumbnail(source,design.data);
    return {imageBase64:result.bytes.toString('base64'),previewSha256:result.imageSha256};
  }
  async approveThumbnail(ownerId:string,channelId:string,projectId:string,body:unknown){
    const input=ThumbnailApprovalSchema.safeParse(body);if(!input.success)throw new BadRequestException(input.error.message);
    const {row,source}=await this.thumbnailContext(ownerId,channelId,projectId,true);
    const result=await composeThumbnail(source,input.data.design);
    if(result.imageSha256!==input.data.previewSha256)throw new ConflictException('Thumbnail source or design changed. Preview it again.');
    const changed=await this.prisma.projectPublication.updateMany({where:{projectId,updatedAt:row.updatedAt,renderProjectId:row.renderProjectId,status:row.status,uploadSessionEncrypted:null,youtubeVideoId:null},
      data:{thumbnailDesign:{design:input.data.design,sourceSha256:result.sourceSha256,imageSha256:result.imageSha256,renderProjectId:row.renderProjectId,approvedAt:new Date().toISOString()},thumbnailStatus:'DESIGN_APPROVED',packagingApprovedAt:null,status:'DRAFT'}});
    if(!changed.count)throw new ConflictException('Publication changed. Preview again.');
    return this.get(ownerId,channelId,projectId);
  }
  async resetThumbnail(ownerId:string,channelId:string,projectId:string){
    const {row}=await this.thumbnailContext(ownerId,channelId,projectId,true);
    const result=await this.prisma.projectPublication.updateMany({where:{projectId,updatedAt:row.updatedAt,status:row.status,uploadSessionEncrypted:null,youtubeVideoId:null},data:{thumbnailDesign:Prisma.DbNull,thumbnailStatus:null,packagingApprovedAt:null,status:'DRAFT'}});
    if(!result.count)throw new ConflictException('Publication changed. Refresh.');
    return this.get(ownerId,channelId,projectId);
  }
  private async selectedThumbnail(row:ProjectPublication,source:Buffer){
    if(!row.thumbnailDesign)return source;
    const saved=SavedThumbnailSchema.parse(row.thumbnailDesign);
    if(saved.renderProjectId!==row.renderProjectId)throw new ConflictException('Thumbnail was approved for another render');
    const result=await composeThumbnail(source,saved.design);
    if(result.sourceSha256!==saved.sourceSha256||result.imageSha256!==saved.imageSha256)throw new ConflictException('Approved thumbnail changed; preview and approve it again');
    return result.bytes;
  }
  async getThumbnail(ownerId:string,channelId:string,projectId:string){
    const {row,source}=await this.thumbnailContext(ownerId,channelId,projectId,false);
    return this.selectedThumbnail(row,source);
  }

  async approvePackaging(ownerId:string,channelId:string,projectId:string){
    await this.project(ownerId,channelId,projectId);
    const row=await this.prisma.projectPublication.findUnique({where:{projectId}});
    if(!row||!['DRAFT','READY','FAILED'].includes(row.status)||row.uploadSessionEncrypted||row.youtubeVideoId)throw new ConflictException('Publication is unavailable or locked');
    await this.verifyRender(this.prisma,ownerId,channelId,projectId,row.renderProjectId,row.scriptVersion);
    if(row.thumbnailDesign){const {source}=await this.thumbnailContext(ownerId,channelId,projectId,true);await this.selectedThumbnail(row,source);}
    SeoSchema.parse(row.metadata);
    const result=await this.prisma.projectPublication.updateMany({where:{projectId,status:row.status,updatedAt:row.updatedAt,uploadSessionEncrypted:null,youtubeVideoId:null},data:{status:'READY',packagingApprovedAt:new Date(),errorMessage:null}});
    if(!result.count)throw new ConflictException('Publication changed. Refresh.');
    return this.get(ownerId,channelId,projectId);
  }

  async queue(ownerId: string, channelId: string, projectId: string, body: unknown, requirePackagingReview=false) {
    const project = await this.project(ownerId, channelId, projectId);
    const request = PublishRequestSchema.safeParse(body);
    if (!request.success) throw new BadRequestException(request.error.message);
    if (project.channel.status !== 'ACTIVE') throw new ConflictException('Channel is paused or archived');
    const connection = await this.youtube.connection(ownerId, channelId);
    if (!connection.configured || !connection.connection) throw new ConflictException('Connect YouTube and configure OAuth before publishing');
    const row = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    if (!row || !['DRAFT','READY','FAILED'].includes(row.status) || row.uploadSessionEncrypted || row.youtubeVideoId) throw new ConflictException('Publication is not ready for a new upload');
    if(requirePackagingReview&&(!row.packagingApprovedAt||row.status!=='READY'))throw new ConflictException('Packaging approval changed; review before automatic upload');
    await this.verifyRender(this.prisma, ownerId, channelId, projectId, row.renderProjectId, row.scriptVersion);
    if(row.thumbnailDesign){const {source}=await this.thumbnailContext(ownerId,channelId,projectId,true);await this.selectedThumbnail(row,source);}
    const scheduled = request.data.mode === 'SCHEDULED';
    const result = await this.prisma.projectPublication.updateMany({ where: { projectId, status: row.status, updatedAt: row.updatedAt },
      data: { status: 'QUEUED', publishAt: scheduled ? new Date(request.data.publishAt!) : null, madeForKids: request.data.madeForKids,
        syntheticContent: request.data.syntheticContent, errorMessage: null } });
    if (!result.count) throw new ConflictException('Publication changed; refresh');
    this.wake();
    return this.get(ownerId, channelId, projectId);
  }

  async resume(ownerId: string, channelId: string, projectId: string, confirmedStopped: boolean) {
    await this.project(ownerId, channelId, projectId);
    if (!confirmedStopped) throw new BadRequestException('Confirm no upload worker is still running');
    const row = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    if (!row || row.youtubeVideoId || (row.status !== 'NEEDS_RECONCILIATION' &&
      !(row.status === 'UPLOADING' && row.updatedAt < new Date(Date.now() - 15 * 60_000)))) throw new ConflictException('No interrupted upload to resume');
    if (row.publishAt && row.publishAt < new Date()) throw new ConflictException('Scheduled time passed; reconcile with YouTube Studio first');
    const result = await this.prisma.projectPublication.updateMany({ where: { projectId, status: row.status, updatedAt: row.updatedAt },
      data: { status: 'QUEUED', errorMessage: null } });
    if (!result.count) throw new ConflictException('Publication changed');
    this.wake(); return this.get(ownerId, channelId, projectId);
  }
  async cancel(ownerId: string, channelId: string, projectId: string) {
    await this.project(ownerId, channelId, projectId);
    const changed = await this.prisma.projectPublication.updateMany({ where: { projectId, status: 'QUEUED', uploadSessionEncrypted: null },
      data: { status: 'READY', errorMessage: null } });
    if (!changed.count) throw new ConflictException('Only a queued upload with no started session can be cancelled');
    return this.get(ownerId, channelId, projectId);
  }
  async reconcile(ownerId: string, channelId: string, projectId: string, videoId: string) {
    await this.project(ownerId, channelId, projectId);
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new BadRequestException('Enter the YouTube video ID');
    const row = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    if (!row || row.status !== 'NEEDS_RECONCILIATION') throw new ConflictException('No upload awaiting reconciliation');
    const access = await this.youtube.access(ownerId, channelId);
    const video = await this.youtube.getVideo(access.token, videoId);
    if (!video || video.snippet?.channelId !== access.youtubeChannelId ||
        video.snippet.title !== SeoSchema.parse(row.metadata).title) throw new ConflictException('Video channel or title does not match the queued upload');
    await this.recordRemote(row, video);
    return this.get(ownerId, channelId, projectId);
  }
  async sync(ownerId: string, channelId: string, projectId: string) {
    await this.project(ownerId, channelId, projectId);
    const row = await this.prisma.projectPublication.findUnique({ where: { projectId } });
    if (!row?.youtubeVideoId) throw new ConflictException('No YouTube video uploaded');
    const attemptedAt = new Date();
    const claim = await this.prisma.projectPublication.updateMany({
      where: { projectId, youtubeVideoId: row.youtubeVideoId,
        OR: [{ lastSyncAttemptAt: null }, { lastSyncAttemptAt: { lt: new Date(Date.now() - 60_000) } }] },
      data: { lastSyncAttemptAt: attemptedAt },
    });
    if (!claim.count) throw new ConflictException('A recent sync attempt exists; wait one minute');
    try {
      const access = await this.youtube.access(ownerId, channelId);
      const video = await this.youtube.getVideo(access.token, row.youtubeVideoId);
      if (!video || video.snippet?.channelId !== access.youtubeChannelId) throw new ConflictException('Video not found on the connected channel');
      await this.recordRemote(row, video, attemptedAt);
      return this.get(ownerId, channelId, projectId);
    } catch (error) {
      await this.prisma.projectPublication.updateMany({ where: { projectId, lastSyncAttemptAt: attemptedAt },
        data: { errorMessage: error instanceof Error ? error.message : 'Status sync failed' } });
      throw error;
    }
  }
  async audience(ownerId:string,channelId:string,projectId:string){
    await this.project(ownerId,channelId,projectId);
    const row=await this.prisma.projectPublication.findUnique({where:{projectId}});
    if(!row?.youtubeVideoId)throw new ConflictException('Upload a video first');
    const access=await this.youtube.access(ownerId,channelId);
    const video=await this.youtube.getVideo(access.token,row.youtubeVideoId);
    if(!video||video.snippet?.channelId!==access.youtubeChannelId)throw new ConflictException('Video does not belong to the connected channel');
    const date=(days:number)=>new Date(Date.now()-days*86400000).toISOString().slice(0,10);
    const report=await this.youtube.audience(access.token,video,date(29),date(1));
    await this.saveAudiencePart(projectId,row.youtubeVideoId,'report',report);
    return this.get(ownerId,channelId,projectId);
  }
  async manualAudience(ownerId:string,channelId:string,projectId:string,body:unknown){
    await this.project(ownerId,channelId,projectId);
    const input=ManualAudienceSchema.safeParse(body);if(!input.success)throw new BadRequestException(input.error.issues.map(x=>x.message).join('; '));
    const row=await this.prisma.projectPublication.findUnique({where:{projectId}});
    if(!row?.youtubeVideoId)throw new ConflictException('Upload a video first');
    await this.saveAudiencePart(projectId,row.youtubeVideoId,'manual',input.data);
    return this.get(ownerId,channelId,projectId);
  }
  private async saveAudiencePart(projectId:string,videoId:string,key:'report'|'manual'|'sync',value:unknown){
    await this.prisma.$transaction(async tx=>{
      const row=await tx.projectPublication.findUnique({where:{projectId}});
      if(!row||row.youtubeVideoId!==videoId)throw new ConflictException('Publication changed; refresh');
      const current=row.audienceInsights&&typeof row.audienceInsights==='object'&&!Array.isArray(row.audienceInsights)?row.audienceInsights:{};
      await tx.projectPublication.update({where:{projectId},data:{audienceInsights:JSON.parse(JSON.stringify({...current,[key]:value}))}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  }
  /** Both upload and SEO validate the exact workflow-managed final render and current approved revision. */
  private async verifyRender(db: Prisma.TransactionClient | PrismaService, ownerId: string, channelId: string,
    projectId: string, renderProjectId: string, scriptVersion: number) {
    const project = await db.videoProject.findFirst({ where: { id: projectId, ownerId, channelId } });
    if (!project?.scriptId) throw new ConflictException('Project has no script');
    const script = await requireApprovedScript(db, ownerId, channelId, project.scriptId);
    if (script.version !== scriptVersion) throw new ConflictException('Approved script version changed');
    const render = await db.renderProject.findFirst({ where: { id: renderProjectId, ownerId, channelId,
      scriptId: script.id, status: 'READY', workflowManaged: true }, include: { outputs: true, qualityChecks: { take: 1, orderBy: { createdAt: 'desc' } } } });
    const stage = await db.productionWorkflowStage.findFirst({ where: { name: 'FINAL_RENDER', status: 'COMPLETED',
      workflow: { projectId, status: { in: ['ACTIVE','WAITING_RENDER','COMPLETED'] } }, output: { path: ['renderProjectId'], equals: renderProjectId } } });
    const output = render?.outputs.find(o => o.type === 'MP4');
    const input = stage?.input as { scriptVersion?: number; scenes?: Array<{ id: string; revision: string }> } | undefined;
    const scenes = await db.scriptScene.findMany({ where: { scriptId: script.id, ownerId, channelId }, orderBy: { sceneNumber: 'asc' } });
    if (!render || !output || !render.qualityChecks[0]?.passed || input?.scriptVersion !== scriptVersion ||
      JSON.stringify(input.scenes) !== JSON.stringify(scenes.map(scene => ({ id: scene.id, revision: sceneRevision(scene) })))) {
      throw new ConflictException('Render is not the approved current final video; restart the workflow');
    }
    return { output, render, project };
  }
  private async recordRemote(row: ProjectPublication, video: YoutubeVideo, syncClaim?: Date) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(video.id)) throw new Error('YouTube did not confirm a valid video ID');
    const status = video.status?.privacyStatus === 'public' ? 'PUBLISHED' :
      video.status?.publishAt && Date.parse(video.status.publishAt) > Date.now() ? 'SCHEDULED' : 'UPLOADED_PRIVATE';
    const observedAt = new Date();
    const counters = normalizeCounters(video.statistics);
    const publishedAt = video.snippet?.publishedAt && Number.isFinite(Date.parse(video.snippet.publishedAt)) ? new Date(video.snippet.publishedAt) : undefined;
    await this.prisma.$transaction(async tx => {
      const updated = await tx.projectPublication.updateMany({ where: { projectId: row.projectId,
        ...(syncClaim ? { lastSyncAttemptAt: syncClaim, youtubeVideoId: video.id } : {}) }, data: {
        youtubeVideoId: video.id, status, uploadSessionEncrypted: null, statistics: { ...counters,
          privacyStatus: video.status?.privacyStatus ?? 'unknown', uploadStatus: video.status?.uploadStatus ?? 'unknown' },
        lastSyncedAt: observedAt, ...(status === 'PUBLISHED' && publishedAt ? { remotePublishedAt: publishedAt } : {}), errorMessage: row.publishAt && status === 'UPLOADED_PRIVATE' ?
          'YouTube returned a private upload without a confirmed future public time. Check YouTube Studio.' : null } });
      if (!updated.count) throw new ConflictException('Sync claim changed');
      if (Object.keys(counters).length) {
        const latest = await tx.publicationMetricSnapshot.findFirst({ where: { projectId: row.projectId }, orderBy: { observedAt: 'desc' } });
        if (!latest || observedAt.getTime() - latest.observedAt.getTime() >= 15 * 60_000) {
          await tx.publicationMetricSnapshot.create({ data: { projectId: row.projectId, observedAt, statistics: counters } });
          // Retain up to 90 days of samples; no invented historical baseline.
          await tx.publicationMetricSnapshot.deleteMany({ where: { projectId: row.projectId, observedAt: { lt: new Date(observedAt.getTime() - 90 * 86400_000) } } });
        }
      }
      if (status === 'PUBLISHED' || status === 'SCHEDULED') {
        const project = await tx.videoProject.findUnique({ where: { id: row.projectId } });
        if (project?.calendarId) await tx.contentCalendar.updateMany({ where: { id: project.calendarId, ownerId: project.ownerId, channelId: project.channelId, status: { not: 'CANCELLED' } }, data: { status: status === 'PUBLISHED' ? 'PUBLISHED' : 'SCHEDULED' } });
      }
    });
  }
  /** Opt-in, one published video per scan, at most one attempted report per day.
   * The connected channel and remote video ownership are reverified by audience(). */
  private async syncAudienceIfDue(){
    const cutoff=new Date(Date.now()-24*3600_000);
    const candidate=await this.prisma.projectPublication.findFirst({where:{status:'PUBLISHED',youtubeVideoId:{not:null},
      project:{channel:{status:'ACTIVE',youtubeConnection:{isNot:null},automation:{is:{config:{path:['autoAudienceSync'],equals:true}}}}},
      OR:[{lastAudienceSyncAttemptAt:null},{lastAudienceSyncAttemptAt:{lt:cutoff}}]},orderBy:{lastAudienceSyncAttemptAt:{sort:'asc',nulls:'first'}},include:{project:true}});
    if(!candidate?.youtubeVideoId)return;
    const attemptedAt=new Date();
    const claimed=await this.prisma.projectPublication.updateMany({where:{projectId:candidate.projectId,youtubeVideoId:candidate.youtubeVideoId,OR:[{lastAudienceSyncAttemptAt:null},{lastAudienceSyncAttemptAt:{lt:cutoff}}]},data:{lastAudienceSyncAttemptAt:attemptedAt}});
    if(!claimed.count)return;
    try{
      await this.audience(candidate.project.ownerId,candidate.project.channelId,candidate.projectId);
      await this.saveAudiencePart(candidate.projectId,candidate.youtubeVideoId,'sync',{status:'success',attemptedAt:attemptedAt.toISOString()});
    }catch(error){
      // Keep the last successful audience report; a missing OAuth scope is not zero retention.
      await this.saveAudiencePart(candidate.projectId,candidate.youtubeVideoId,'sync',{status:'failed',attemptedAt:attemptedAt.toISOString(),message:'Audience report unavailable. Check Analytics API access and reconnect if necessary.'});
      this.logger.warn('Automatic audience report unavailable for '+candidate.projectId);
    }
  }
  private async scan() {
    const queued = await this.prisma.projectPublication.findFirst({ where: { status: 'QUEUED' }, orderBy: { updatedAt: 'asc' },
      include: { project: true } });
    if (queued) {
      const claimed = await this.prisma.projectPublication.updateMany({ where: { projectId: queued.projectId, status: 'QUEUED', updatedAt: queued.updatedAt }, data: { status: 'UPLOADING' } });
      if (claimed.count) await this.process(queued);
    }
    const now = new Date();
    const stale = (minutes: number) => ({ AND: [
      { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(now.getTime() - minutes * 60_000) } }] },
      { OR: [{ lastSyncAttemptAt: null }, { lastSyncAttemptAt: { lt: new Date(now.getTime() - minutes * 60_000) } }] },
    ] });
    const candidate = await this.prisma.projectPublication.findFirst({ where: {
      youtubeVideoId: { not: null }, project: { channel: { status: 'ACTIVE', youtubeConnection: { isNot: null } } },
      OR: [
        { status: 'SCHEDULED', publishAt: { lte: now }, ...stale(10) },
        { status: { in: ['PUBLISHED', 'UPLOADED_PRIVATE'] }, ...stale(360) },
      ],
    }, orderBy: { lastSyncAttemptAt: { sort: 'asc', nulls: 'first' } }, include: { project: true } });
    if (candidate) {
      try { await this.sync(candidate.project.ownerId, candidate.project.channelId, candidate.projectId); }
      catch (error) { this.logger.warn('YouTube status or statistics sync failed: ' + (error instanceof Error ? error.message : String(error))); }
    }
    await this.syncAudienceIfDue();
  }
  private async process(row: ProjectPublication & { project: { ownerId: string; channelId: string } }) {
    let sessionCreated = Boolean(row.uploadSessionEncrypted);
    const { ownerId, channelId } = row.project;
    try {
      if (row.madeForKids === null) throw new Error('Audience setting is required');
      if (row.publishAt && row.publishAt < new Date(Date.now() + 60_000)) throw new Error('Scheduled time has passed or is too close; set a new schedule');
      const { render, output } = await this.verifyRender(this.prisma, ownerId, channelId, row.projectId, row.renderProjectId, row.scriptVersion);
      const channel = await this.prisma.channel.findFirst({ where: { id: channelId, ownerId } });
      if (channel?.status !== 'ACTIVE') throw new Error('Channel is not active');
      const access = await this.youtube.access(ownerId, channelId);
      const root = process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
      const file = await resolveStorageFile(root, output.relativePath);
      // Freeze the exact approved design before initiating the upload, so a
      // rendering/font/source change cannot silently substitute another image.
      const thumbnail=render.outputs.find(o=>o.type==='THUMBNAIL');
      const approvedThumbnail=render.width>=render.height&&thumbnail&&row.thumbnailDesign?await this.selectedThumbnail(row,await fs.readFile(await resolveStorageFile(root,thumbnail.relativePath))):undefined;
      if(row.thumbnailDesign&&!approvedThumbnail)throw new ConflictException('Approved thumbnail is unavailable');
      const video = await uploadVideo({ file, token: access.token, metadata: SeoSchema.parse(row.metadata),
        madeForKids: row.madeForKids, syntheticContent: row.syntheticContent, publishAt: row.publishAt ?? undefined,
        session: row.uploadSessionEncrypted ? decryptSecret(row.uploadSessionEncrypted, row.projectId) : undefined,
        persistSession: async location => {
          const encrypted = encryptSecret(location, row.projectId);
          await this.prisma.projectPublication.update({ where: { projectId: row.projectId }, data: { uploadSessionEncrypted: encrypted } });
          sessionCreated = true;
        },
        heartbeat: async () => { const result = await this.prisma.projectPublication.updateMany({ where: { projectId: row.projectId, status: 'UPLOADING' }, data: { updatedAt: new Date() } });
          if (!result.count) throw new Error('Upload claim changed'); },
      });
      await this.recordRemote(row, video);
      // Custom thumbnails on Shorts are not guaranteed; keep the generated frame locally.
      let thumbnailStatus = 'SKIPPED_SHORT';
      if (render.width >= render.height) {
        thumbnailStatus = 'NO_THUMBNAIL';
        const thumbnail = render.outputs.find(o => o.type === 'THUMBNAIL');
        if (thumbnail) {
          try {
            const bytes = approvedThumbnail??await fs.readFile(await resolveStorageFile(root, thumbnail.relativePath));
            if (bytes.length > 2 * 1024 * 1024) throw new Error('Thumbnail too large');
            const res = await fetch('https://www.googleapis.com/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=' + encodeURIComponent(video.id),
              { method: 'POST', headers: { Authorization: 'Bearer ' + access.token, 'Content-Type': 'image/jpeg' }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30_000) });
            thumbnailStatus = res.ok ? 'UPLOADED' : 'FAILED_HTTP_' + res.status;
          } catch { thumbnailStatus = 'FAILED'; }
        }
      }
      await this.prisma.projectPublication.update({ where: { projectId: row.projectId }, data: { thumbnailStatus } });
    } catch (error) {
      // A session can contain a completed upload whose response was lost. Never create another in that case.
      await this.prisma.projectPublication.updateMany({ where: { projectId: row.projectId, status: 'UPLOADING' }, data: {
        status: sessionCreated ? 'NEEDS_RECONCILIATION' : 'FAILED', errorMessage: error instanceof Error ? error.message : 'Upload failed' } });
    }
  }
}
