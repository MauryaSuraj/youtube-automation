import { measuredCaptions } from './speech-captions';
import { shotTiming } from '../media/shot-timing';
import { chooseResearchThumbnail } from '../research/content-intelligence';
import { renderNarratedStory } from './narrated-renderer';
import { effectWav, resolveSoundCues, CueEffectSchema, SOUND_EFFECTS } from '../episode/sound-cues';
import { episodeShot, hasEpisodeVideo, isGuidedEpisode,isClipEngine } from '../episode/episode-shot';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { resolveStorageFile } from '../common/storage-path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isApprovedAsset, isHumanApprovedAsset, requireApprovedScript, sceneRevision } from '../common/production-prerequisites';
import { renderVisualStory, probeSceneVideo } from '../media/scene-video';
import { resolveMusicMood,ResolvedMood,ScoreMoodSchema,SCORE_MOODS } from './adaptive-music';
import { hasEditingAudio,previewMood,audioLibrary,captionCues,defaultEditing,EditingConfigSchema,EditingSnapshot,EditingSnapshotSchema,freezeEditing,mixEditingAudio } from './editing';
import { RenderManifest, selectRenderManifest } from './render-manifest';
import { requiredMediaKinds } from '../common/visual-story';
import { QueueDispatchService } from '../queue/queue-dispatch.service';
import { completeWorkflowStage, lockWorkflowClaim, WorkflowClaim } from '../video-projects/workflow-fence';

interface RenderJobPayload {
  projectId: string;
  ownerId: string;
  channelId: string;
  scriptVersion?: number;
  manifest?: RenderManifest;
  editing?:EditingSnapshot;
}

type TimelineScene = {
  sceneNumber: number;
  sceneTitle: string;
  durationSeconds: number;
  narration: string;
  subtitleText: string;
  captionCues?:ReturnType<typeof captionCues>;
  audioDuration?:number;
  plannedDurationSeconds?:number;
  captionTiming?:string;
  soundCueWarnings?:string[];
  timingWarning?:string;
  musicMood?:ResolvedMood;
  musicSource?:string;
  cameraDirection?:string|null;
  cinematicClipDuration?:number;
  cues?:Array<{path:string;offsetSeconds:number;duration:number}>;
  imagePath?: string;
  audioPath?: string;
  videoPath?: string;
  imageAssetId?: string;
  voiceAssetId?: string;
  videoAssetId?: string;
  sceneId: string;
  revision: string;
};

@Injectable()
export class RenderService implements OnModuleInit, OnModuleDestroy {
  private readonly connection: Redis;
  private worker?: Worker<RenderJobPayload>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: QueueDispatchService,
  ) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }

  async onModuleInit(): Promise<void> {
    this.worker = new Worker<RenderJobPayload>(
      'video-render',
      async (job) => this.processRender(job),
      { connection: this.connection, concurrency: 1 },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.connection.quit();
  }

  async editingSettings(ownerId:string,channelId:string) {
    const channel=await this.prisma.channel.findFirst({where:{ownerId,id:channelId},include:{settings:true}});
    if(!channel)throw new NotFoundException('Channel not found');
    const config=(channel.settings?.aiPromptConfig as {renderEditing?:unknown}|null)?.renderEditing;
    return {config:EditingConfigSchema.parse(config??{}),tracks:await audioLibrary(),musicMoods:SCORE_MOODS,soundEffects:SOUND_EFFECTS.filter(v=>v!=='none')};
  }
  async previewMusic(ownerId:string,channelId:string,mood:unknown){
    const settings=await this.editingSettings(ownerId,channelId);
    const parsed=ScoreMoodSchema.safeParse(mood);
    if(!parsed.success)throw new ConflictException('Unknown music mood');
    return previewMood(parsed.data,settings.config);
  }
  async previewSound(ownerId:string,channelId:string,effect:unknown){
    await this.editingSettings(ownerId,channelId);
    const parsed=CueEffectSchema.safeParse(effect);
    if(!parsed.success||parsed.data==='none')throw new ConflictException('Unknown audible sound effect');
    return effectWav(parsed.data,4).bytes;
  }
  async saveEditing(ownerId:string,channelId:string,body:unknown){
    const parsed=EditingConfigSchema.safeParse(body);
    if(!parsed.success)throw new ConflictException(parsed.error.message);
    await freezeEditing(parsed.data);
    await this.prisma.$transaction(async tx=>{
      const channel=await tx.channel.findFirst({where:{id:channelId,ownerId},include:{settings:true}});
      if(!channel)throw new NotFoundException('Channel not found');
      const prior=channel.settings?.aiPromptConfig;
      const config={...(prior&&typeof prior==='object'&&!Array.isArray(prior)?prior:{}),renderEditing:parsed.data};
      await tx.channelSettings.upsert({where:{channelId},create:{channelId,aiPromptConfig:config},update:{aiPromptConfig:config}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return this.editingSettings(ownerId,channelId);
  }
  private async editingSnapshot(channelId:string){
    const settings=await this.prisma.channelSettings.findUnique({where:{channelId},select:{aiPromptConfig:true}});
    const config=(settings?.aiPromptConfig as {renderEditing?:unknown}|null)?.renderEditing;
    return config?freezeEditing(config):undefined;
  }

  async projects(ownerId: string, channelId: string) {
    return this.prisma.renderProject.findMany({
      where: { ownerId, channelId },
      include: {
        outputs: true,
        renderJobs: { orderBy: { createdAt: 'desc' } },
        qualityChecks: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createProject(
    ownerId: string,
    channelId: string,
    scriptId: string,
    format: 'landscape' | 'portrait' | 'preview',
  ) {
    const script = await this.prisma.script.findFirst({
      where: { id: scriptId, ownerId, channelId },
    });
    if (!script) throw new NotFoundException('Script not found');

    const content = script.content as { title?: string };
    const dimensions =
      format === 'portrait'
        ? { width: 1080, height: 1920 }
        : format === 'preview'
          ? (script.productionMode === 'VISUAL_STORY' ? { width: 720, height: 1280 } : { width: 1280, height: 720 })
          : { width: 1920, height: 1080 };

    return this.prisma.renderProject.create({
      data: {
        ownerId,
        channelId,
        scriptId,
        title: content.title ?? script.title,
        format,
        width: dimensions.width,
        height: dimensions.height,
        fps: 30,
        status: 'DRAFT',
        timeline: {},
      },
    });
  }

  async enqueueRender(ownerId: string, channelId: string, projectId: string) {
    const project = await this.prisma.renderProject.findFirst({
      where: { id: projectId, ownerId, channelId },
    });
    if (!project) throw new NotFoundException('Render project not found');
    if (project.workflowManaged) throw new ConflictException('Restart the production workflow to retry this managed render');
    const script = await requireApprovedScript(this.prisma, ownerId, channelId, project.scriptId);

    const editing=await this.editingSnapshot(channelId);
    const correlationId = randomUUID();
    const queueJobId = randomUUID();
    const record = await this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.renderProject.updateMany({
        where: { id: projectId, ownerId, channelId, status: { notIn: ['QUEUE_PENDING', 'RENDERING'] } },
        data: { status: 'QUEUE_PENDING', errorMessage: null },
      });
      if (!claimed.count) throw new ConflictException('Render is already queued or running');
      const job = await transaction.renderJob.create({
        data: {
          projectId,
          queueJobId,
          correlationId,
          status: 'QUEUE_PENDING',
          progress: 0,
          maxAttempts: 1,
        },
      });
      await transaction.queueDispatch.create({
        data: {
          renderJobId: job.id,
          queueName: 'video-render',
          queueJobId,
          jobName: 'render-project',
          payload: { projectId, ownerId, channelId, scriptVersion: script.version, ...(editing?{editing}:{}) },
          maxAttempts: 1,
        },
      });
      return job;
    });
    this.dispatcher.wake();
    return record;
  }

  async enqueueWorkflowRender(
    ownerId: string, channelId: string, claim: WorkflowClaim,
    input: { scriptId: string; scriptVersion: number; scenes: Array<{ id: string; revision: string }>; manifest?: RenderManifest; aspectRatio?: '9:16' | '16:9'; editing?:EditingSnapshot },
    final: boolean,
  ) {
    const queueJobId = randomUUID();
    const stage = final ? 'FINAL_RENDER' : 'RENDER';
    const editing=final?input.editing:await this.editingSnapshot(channelId);
    const result = await this.prisma.$transaction(async (transaction) => {
      await lockWorkflowClaim(transaction, claim, stage);
      const script = await requireApprovedScript(transaction, ownerId, channelId, input.scriptId);
      if (script.version !== input.scriptVersion) throw new ConflictException('Script changed before preview rendering');
      const scenes = await transaction.scriptScene.findMany({
        where: { ownerId, channelId, scriptId: script.id }, orderBy: { sceneNumber: 'asc' },
      });
      if (!scenes.length || JSON.stringify(scenes.map(scene => ({ id: scene.id, revision: sceneRevision(scene) }))) !==
          JSON.stringify(input.scenes)) {
        throw new ConflictException('Scenes changed before preview rendering');
      }
      if (final && (!input.manifest || !input.aspectRatio)) {
        throw new ConflictException('This preview does not have a frozen asset manifest; restart and review a new preview');
      }
      const assets = await transaction.mediaAsset.findMany({
        where: { ownerId, channelId, scriptId: script.id, status: 'READY', kind: { in: requiredMediaKinds(script.productionMode,hasEpisodeVideo(script.content)?'ltx':undefined) } },
        select: { id: true, sceneId: true, kind: true, relativePath: true, metadata: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const manifest = selectRenderManifest(input.scenes, assets, script.version, script.productionMode, final ? input.manifest : undefined,script.content);
      const channel = await transaction.channel.findFirst({
        where: { id: channelId, ownerId }, select: { preferredAspectRatio: true },
      });
      if (!channel) throw new NotFoundException('Channel not found');
      const aspectRatio = final ? input.aspectRatio! : script.productionMode === 'VISUAL_STORY' || channel.preferredAspectRatio === '9:16' ? '9:16' : '16:9';
      const project = await transaction.renderProject.create({
        data: {
          ownerId, channelId, scriptId: script.id, title: script.title,
          format: final ? (aspectRatio === '9:16' ? 'portrait' : 'landscape') : 'preview',
          width: aspectRatio === '9:16' ? (final ? 1080 : 720) : (final ? 1920 : 1280),
          height: aspectRatio === '9:16' ? (final ? 1920 : 1280) : (final ? 1080 : 720),
          fps: 30, status: 'QUEUE_PENDING', timeline: {}, workflowManaged: true,
        },
      });
      const job = await transaction.renderJob.create({
        data: {
          projectId: project.id, queueJobId, correlationId: randomUUID(), status: 'QUEUE_PENDING',
          progress: 0, maxAttempts: 1,
        },
      });
      await transaction.queueDispatch.create({
        data: {
          renderJobId: job.id, queueName: 'video-render', queueJobId, jobName: 'render-project',
          payload: { projectId: project.id, ownerId, channelId, scriptVersion: script.version, manifest, ...(editing?{editing}:{}) }, maxAttempts: 1,
        },
      });
      await completeWorkflowStage(transaction, claim, stage, { renderProjectId: project.id, renderJobId: job.id, manifest, aspectRatio, ...(editing?{editing}:{}) }, {
        status: 'WAITING_RENDER', stage: final ? 'FINAL_RENDERING' : 'PREVIEW_RENDER',
        message: `${final ? 'Final' : 'Preview'} render queued; Render Studio verifies its files and quality.`,
      });
      return { project, job };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    this.dispatcher.wake();
    return result;
  }

  async cancelJob(ownerId: string, channelId: string, projectId: string, jobId: string) {
    const job = await this.prisma.renderJob.findFirst({
      where: { id: jobId, projectId, project: { ownerId, channelId } },
    });
    if (!job) throw new NotFoundException('Render job not found');
    if (job.status === 'CANCELLED') return { id: job.id, status: 'CANCELLED' as const };
    if (job.status !== 'QUEUE_PENDING' || job.attempts !== 0) {
      throw new ConflictException('Only jobs that have not started can be cancelled');
    }
    await this.prisma.$transaction(async (transaction) => {
      const cancelled = await transaction.renderJob.updateMany({
        where: {
          id: job.id, projectId, status: 'QUEUE_PENDING', attempts: 0,
          project: { ownerId, channelId },
        },
        data: { status: 'CANCELLED', errorMessage: null, completedAt: new Date() },
      });
      if (!cancelled.count) {
        const current = await transaction.renderJob.findFirst({
          where: { id: job.id, projectId, project: { ownerId, channelId } },
        });
        if (current?.status === 'CANCELLED') return;
        throw new ConflictException('Job already started or changed; refresh and try again');
      }
      const project = await transaction.renderProject.updateMany({
        where: {
          id: projectId, ownerId, channelId, status: 'QUEUE_PENDING',
          renderJobs: { none: { id: { not: job.id }, status: { in: ['QUEUE_PENDING', 'RUNNING'] } } },
        },
        data: { status: 'CANCELLED', errorMessage: null },
      });
      if (!project.count) throw new ConflictException('Render project changed; refresh and try again');
    });
    return { id: job.id, status: 'CANCELLED' as const };
  }

  async recoverStoppedJob(
    ownerId: string, channelId: string, projectId: string, jobId: string, confirmedStopped: unknown,
  ) {
    if (confirmedStopped !== true) {
      throw new ConflictException('Confirm that the worker and render processes have stopped before recovery');
    }
    const job = await this.prisma.renderJob.findFirst({
      where: { id: jobId, projectId, project: { ownerId, channelId } },
    });
    if (!job) throw new NotFoundException('Render job not found');
    if (!['RUNNING', 'QUEUE_PENDING'].includes(job.status) || job.attempts < 1) {
      throw new ConflictException('Only a previously started, unfinished job can be recovered');
    }
    await this.dispatcher.requireInactiveEntry('video-render', job.queueJobId);
    const message = 'Marked failed by operator after confirming the worker and render processes stopped';
    await this.prisma.$transaction(async (transaction) => {
      const failed = await transaction.renderJob.updateMany({
        where: { id: job.id, projectId, project: { ownerId, channelId }, status: job.status, attempts: job.attempts },
        data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
      });
      if (!failed.count) throw new ConflictException('Job changed during recovery; refresh and investigate');
      const project = await transaction.renderProject.updateMany({
        where: {
          id: projectId, ownerId, channelId, status: { in: ['QUEUE_PENDING', 'RENDERING'] },
          renderJobs: { none: { id: { not: job.id }, status: { in: ['QUEUE_PENDING', 'RUNNING'] } } },
        },
        data: { status: 'FAILED', errorMessage: message },
      });
      if (!project.count) throw new ConflictException('Render project changed during recovery; investigate');
    });
    return { id: job.id, status: 'FAILED' as const };
  }

  async getProject(ownerId: string, channelId: string, projectId: string) {
    const project = await this.prisma.renderProject.findFirst({
      where: { id: projectId, ownerId, channelId },
      include: {
        outputs: true,
        renderJobs: { orderBy: { createdAt: 'desc' } },
        qualityChecks: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!project) throw new NotFoundException('Render project not found');
    return project;
  }

  async getOutputFile(
    ownerId: string,
    channelId: string,
    projectId: string,
    outputType: 'MP4' | 'PREVIEW' | 'THUMBNAIL' | 'SUBTITLE',
  ) {
    const output = await this.prisma.renderOutput.findFirst({
      where: {
        projectId,
        type: outputType,
        project: { ownerId, channelId },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!output) throw new NotFoundException('Render output not found');
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const absolutePath = await this.resolveStorageFile(storageRoot, output.relativePath);
    return { absolutePath, mimeType: output.mimeType, fileName: path.basename(absolutePath) };
  }

  private async resolveStorageFile(storageRoot: string, relativePath: string): Promise<string> {
    return resolveStorageFile(storageRoot, relativePath);
  }

  private async updateProgress(job: Job<RenderJobPayload>, attempt: number, progress: number, timeline?: TimelineScene[]): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.renderJob.updateMany({
        where: { queueJobId: job.id, status: 'RUNNING', attempts: attempt },
        data: { progress },
      });
      if (!current.count) throw new Error('Render job attempt is no longer active');
      if (timeline) {
        await transaction.renderProject.update({
          where: { id: job.data.projectId },
          data: { timeline, status: 'RENDERING' },
        });
      }
    });
    await job.updateProgress(progress);
  }

  private async renderWithRemotion(
    project: {
      id: string;
      title: string;
      width: number;
      height: number;
      fps: number;
    },
    timeline: TimelineScene[],
    publicDir: string,
    outputPath: string,
    editing=defaultEditing(),
  ): Promise<void> {
    const bundleModule = await import('@remotion/bundler');
    const rendererModule = await import('@remotion/renderer');
    const entryPoint = path.resolve(process.cwd(), 'remotion/src/index.ts');
    const bundleUrl = await bundleModule.bundle({
      entryPoint,
      publicDir,
    });
    const composition = await rendererModule.selectComposition({
      serveUrl: bundleUrl,
      browserExecutable: process.env.CHROME_BIN ?? '/usr/bin/chromium',
      chromiumOptions: { enableMultiProcessOnLinux: false },
      id: 'AI-Creator-Scene-Video',
      inputProps: {
        title: project.title,
        scenes: timeline,
        width: project.width,
        height: project.height,
        fps: project.fps, editing,
      },
    });
    await rendererModule.renderMedia({
      composition,
      serveUrl: bundleUrl,
      codec: 'h264',
      outputLocation: outputPath,
      concurrency: 1,
      imageFormat: 'jpeg',
      browserExecutable: process.env.CHROME_BIN ?? '/usr/bin/chromium',
      chromiumOptions: { enableMultiProcessOnLinux: false },
      inputProps: {
        title: project.title,
        scenes: timeline,
        width: project.width,
        height: project.height,
        fps: project.fps, editing,
      },
    });
  }

  private buildSrt(timeline: TimelineScene[]): string {
    let cursor = 0;
    let index=0;
    return timeline.flatMap(scene=>{
      const start=cursor;cursor+=scene.durationSeconds;
      const cues=scene.captionCues??[{text:scene.subtitleText||scene.narration,start:0,end:scene.durationSeconds}];
      return cues.map(cue=>[String(++index),`${this.formatSrtTime(start+cue.start)} --> ${this.formatSrtTime(start+cue.end)}`,cue.text,''].join('\n'));
    }).join('\n');
  }

  private formatSrtTime(seconds: number): string {
    const totalMilliseconds = Math.max(0, Math.round(seconds * 1000));
    const safe = Math.floor(totalMilliseconds / 1000);
    const milliseconds = totalMilliseconds % 1000;
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(milliseconds).padStart(3, '0')}`;
  }

  private async runFfmpeg(args: string[]): Promise<void> {
    await this.runBinary('ffmpeg', args);
  }

  private runBinary(binary: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`${binary} failed (${code}): ${stderr.slice(-4000)}`));
      });
    });
  }

  private runFfprobe(args: string[]): Promise<unknown> {
    return this.runBinary('ffprobe', args).then((output) => JSON.parse(output));
  }

  private evaluateQuality(
    probe: unknown,
    expectedWidth: number,
    expectedHeight: number,
    expectedFps: number,
    expectedDuration: number,
    requireAudio = true,
  ): {
    passed: boolean;
    codec?: string;
    width?: number;
    height?: number;
    fps?: number;
    durationSeconds?: number;
    hasVideo: boolean;
    hasAudio: boolean;
    details: Record<string, unknown>;
  } {
    const data = probe as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        r_frame_rate?: string;
      }>;
    };
    const streams = data.streams ?? [];
    const video = streams.find((stream) => stream.codec_type === 'video');
    const audio = streams.find((stream) => stream.codec_type === 'audio');
    const durationSeconds = Number(data.format?.duration ?? 0);
    let fps: number | undefined;
    if (video?.r_frame_rate) {
      const [numerator, denominator] = video.r_frame_rate.split('/').map(Number);
      fps = denominator ? numerator / denominator : undefined;
    }
    const width = video?.width;
    const height = video?.height;
    const passed =
      Boolean(video) &&
      video?.codec_name === 'h264' &&
      width === expectedWidth &&
      height === expectedHeight &&
      (!requireAudio || Boolean(audio)) &&
      fps !== undefined &&
      Math.abs(fps - expectedFps) < 0.01 &&
      Number.isFinite(durationSeconds) &&
      Math.abs(durationSeconds - expectedDuration) <= 1 / expectedFps + 0.05;
    return {
      passed,
      codec: video?.codec_name,
      width,
      height,
      fps,
      durationSeconds,
      hasVideo: Boolean(video),
      hasAudio: Boolean(audio),
      details: {
        expectedWidth,
        expectedHeight,
        expectedFps,
        expectedDuration,
        requireAudio,
        streamCount: streams.length,
      },
    };
  }

  private async processRender(job: Job<RenderJobPayload>): Promise<string> {
    const payload = job.data;
    let attempt: number | undefined;
    try {
      if (!job.id) throw new Error('Render job ID is missing');
      const queueJobId = job.id;
      attempt = await this.prisma.$transaction(async (transaction) => {
        const started = await transaction.renderJob.updateMany({
          where: { queueJobId, projectId: payload.projectId, status: 'QUEUE_PENDING' },
          data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date(), errorMessage: null },
        });
        if (!started.count) throw new Error('Render job is not queued');
        const current = await transaction.renderJob.findUniqueOrThrow({ where: { queueJobId }, select: { attempts: true } });
        await transaction.renderProject.update({
          where: { id: payload.projectId },
          data: { status: 'RENDERING', errorMessage: null },
        });
        return current.attempts;
      });
      const project = await this.prisma.renderProject.findUnique({
        where: { id: payload.projectId },
      });
      if (!project) throw new NotFoundException('Render project not found');
      const script = await requireApprovedScript(this.prisma, payload.ownerId, payload.channelId, project.scriptId);
      if (payload.scriptVersion !== undefined && payload.scriptVersion !== script.version) {
        throw new Error('Script changed while render was queued; approve the current version and render again');
      }

      const storageRoot =
        process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
      const projectDir = path.join(storageRoot, 'projects', project.id, 'renders', job.id);
      const publicDir = path.join(projectDir, 'public');
      const outputDir = path.join(projectDir, 'output');
      await fs.mkdir(path.join(publicDir, 'images'), { recursive: true });
      await fs.mkdir(path.join(publicDir, 'audio'), { recursive: true });
      await fs.mkdir(path.join(publicDir, 'videos'), { recursive: true });
      await fs.mkdir(outputDir, { recursive: true });

      const scenes = await this.prisma.scriptScene.findMany({
        where: { scriptId: project.scriptId, ownerId: payload.ownerId, channelId: payload.channelId },
        orderBy: { sceneNumber: 'asc' },
      });
      if (!scenes.length) throw new Error('Script has no scene breakdown');

      const visualStory = script.productionMode === 'VISUAL_STORY';
      const editing=payload.editing?EditingSnapshotSchema.parse(payload.editing):await freezeEditing({});
      const manifest = payload.manifest;
      if (manifest && (manifest.length !== scenes.length || scenes.some((scene, index) =>
          scene.id !== manifest[index].sceneId || sceneRevision(scene) !== manifest[index].revision))) {
        throw new Error('Storyboard changed while render was queued; review a new preview');
      }
      const timeline: TimelineScene[] = [];
      for (const scene of scenes) {
        if (!Number.isInteger(scene.durationSeconds) || scene.durationSeconds <= 0) {
          throw new Error(`Scene ${scene.sceneNumber} has an invalid duration`);
        }
        const revision = sceneRevision(scene);
        const frozen = manifest?.find(row => row.sceneId === scene.id);
        const matches = (asset: { id: string; metadata: Prisma.JsonValue }, kind: string) =>
          (!manifest || frozen?.assets.some(item => item.kind === kind && item.id === asset.id)) &&
          (isGuidedEpisode(script.content)?isHumanApprovedAsset:isApprovedAsset)(asset.metadata, script.version, revision);
        const shot=episodeShot(script.content,scene.id);
        const musicMood=editing.config.musicMode==='adaptive'?resolveMusicMood({musicMood:shot?.musicMood,emotion:shot?.emotion,action:shot?.action,
          sceneTitle:scene.sceneTitle,narration:scene.narration,visualDescription:scene.visualDescription}):undefined;
        const musicInfo=musicMood?{musicMood,musicSource:musicMood==='silence'?'silence':editing.config.moodTracks[musicMood]??'Local ambient score'}:{};
        if (visualStory) {
          const videoAssets = await this.prisma.mediaAsset.findMany({
            where: { ownerId: payload.ownerId, channelId: payload.channelId, scriptId: project.scriptId,
              sceneId: scene.id, kind: 'SCENE_VIDEO', status: 'READY' },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
          const video = videoAssets.find(asset => matches(asset, 'SCENE_VIDEO'));
          if (!video?.relativePath) throw new Error('Scene ' + scene.sceneNumber + ' requires the approved video clip for the current revision');
          const source = await this.resolveStorageFile(storageRoot, video.relativePath);
          const metadata = video.metadata as { sha256?: string };
          const videoName = 'scene-' + scene.sceneNumber + '.mp4';
          const destination = path.join(publicDir, 'videos', videoName);
          await fs.copyFile(source, destination);
          if (!metadata?.sha256 || createHash('sha256').update(await fs.readFile(destination)).digest('hex') !== metadata.sha256) {
            throw new Error('Imported scene video changed on disk; import and approve it again');
          }
          await probeSceneVideo(destination, scene.durationSeconds);
          timeline.push({ sceneNumber: scene.sceneNumber, sceneId: scene.id, revision,
            sceneTitle: scene.sceneTitle, durationSeconds: scene.durationSeconds, narration: '', subtitleText: '',...musicInfo,
            videoPath: 'videos/' + videoName, videoAssetId: video.id });
          continue;
        }
        const imageAssets = await this.prisma.mediaAsset.findMany({
          where: {
            ownerId: payload.ownerId,
            channelId: payload.channelId,
            scriptId: project.scriptId,
            sceneId: scene.id,
            kind: 'SCENE_IMAGE',
            status: 'READY',
          },
          orderBy: { createdAt: 'desc' },
        });
        const voiceAssets = await this.prisma.mediaAsset.findMany({
          where: {
            ownerId: payload.ownerId,
            channelId: payload.channelId,
            scriptId: project.scriptId,
            sceneId: scene.id,
            kind: 'VOICE_AUDIO',
            status: 'READY',
          },
          orderBy: { createdAt: 'desc' },
        });

        const image = imageAssets.find(asset => matches(asset, 'SCENE_IMAGE'));
        const voice = voiceAssets.find(asset => matches(asset, 'VOICE_AUDIO'));
        if (!image?.relativePath || !voice?.relativePath) {
          throw new Error(`Scene ${scene.sceneNumber} requires an approved image and voice for the current script and scene revision`);
        }
        const imageSource = await this.resolveStorageFile(storageRoot, image.relativePath);
        const audioSource = await this.resolveStorageFile(storageRoot, voice.relativePath);
        const audioProbe = await this.runFfprobe([
          '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', audioSource,
        ]) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string }> };
        const audioDuration = Number(audioProbe.format?.duration);
        if (!audioProbe.streams?.some((stream) => stream.codec_type === 'audio') ||
            !Number.isFinite(audioDuration) || audioDuration <= 0) {
          throw new Error(`Scene ${scene.sceneNumber} has invalid voice audio`);
        }
        const imageName = `scene-${scene.sceneNumber}${path.extname(imageSource)}`;
        const audioName = `scene-${scene.sceneNumber}${path.extname(audioSource)}`;
        await fs.copyFile(imageSource, path.join(publicDir, 'images', imageName));
        await fs.copyFile(audioSource, path.join(publicDir, 'audio', audioName));
        for(const [asset,copy] of [[image,path.join(publicDir,'images',imageName)],[voice,path.join(publicDir,'audio',audioName)]] as const){
          const expected=(asset.metadata as {sha256?:string}|null)?.sha256;
          if(expected&&createHash('sha256').update(await fs.readFile(copy)).digest('hex')!==expected)throw new Error('Approved media changed on disk; regenerate and review');
        }

        const timing=shotTiming(scene.durationSeconds,audioDuration,shot?.engine);
        const captions=measuredCaptions(scene.subtitleText??scene.narration,audioDuration,voice.metadata);
        const cinematic=shot;
        let cinematicClip:{videoPath:string;videoAssetId:string;cinematicClipDuration:number}|undefined;
        if(isClipEngine(cinematic?.engine)){
          const clips=await this.prisma.mediaAsset.findMany({where:{ownerId:payload.ownerId,channelId:payload.channelId,scriptId:project.scriptId,sceneId:scene.id,kind:'SCENE_VIDEO',status:'READY'},orderBy:[{createdAt:'desc'},{id:'desc'}]});
          const clip=clips.find(c=>{const m=c.metadata as {referenceImageAssetId?:string;referenceVoiceAssetId?:string};return matches(c,'SCENE_VIDEO')&&(!m.referenceImageAssetId||m.referenceImageAssetId===image.id)&&(!m.referenceVoiceAssetId||m.referenceVoiceAssetId===voice.id);});
          if(!clip?.relativePath)throw new Error('Approve the cinematic clip for '+scene.sceneTitle+' before rendering');
          const filename='shot-'+scene.sceneNumber+'.mp4',destination=path.join(publicDir,'videos',filename);
          await fs.copyFile(await this.resolveStorageFile(storageRoot,clip.relativePath),destination);
          const expected=(clip.metadata as {sha256?:string}|null)?.sha256;
          if(!expected||createHash('sha256').update(await fs.readFile(destination)).digest('hex')!==expected)throw new Error('Approved cinematic clip changed; review it again');
          const clipMeta=clip.metadata as {effectiveDurationSeconds?:number;referenceVoiceAssetId?:string;referenceVoiceSha256?:string};
          const clipDuration=cinematic?.engine==='layered-2d'&&clipMeta.referenceVoiceSha256?timing.effectiveSeconds:scene.durationSeconds;
          if(clipMeta.referenceVoiceSha256&&(clipMeta.effectiveDurationSeconds!==clipDuration||clipMeta.referenceVoiceAssetId!==voice.id||clipMeta.referenceVoiceSha256!==(voice.metadata as {sha256?:string}).sha256))throw new Error('2D clip timing or voice changed; regenerate and review it.');
          await probeSceneVideo(destination,clipDuration);
          cinematicClip={videoPath:'videos/'+filename,videoAssetId:clip.id,cinematicClipDuration:clipDuration};
        }
        const cues:Array<{path:string;offsetSeconds:number;duration:number}>=[];
        const sound=cinematic?resolveSoundCues(scene.soundEffects,scene.durationSeconds):{cues:[],warnings:[]};
        for(const [index,cue] of sound.cues.entries()){
          const effect=effectWav(cue.effect!,scene.durationSeconds-cue.offsetSeconds);
          const filename='cue-'+scene.sceneNumber+'-'+index+'.wav';
          await fs.writeFile(path.join(publicDir,'audio',filename),effect.bytes);
          cues.push({path:'audio/'+filename,offsetSeconds:cue.offsetSeconds,duration:effect.duration});
        }
        timeline.push({
          sceneNumber: scene.sceneNumber,
          sceneId: scene.id,
          revision,
          sceneTitle: scene.sceneTitle,
          ...(cinematic?{cameraDirection:scene.cameraDirection,cues,soundCueWarnings:sound.warnings}:{}),
          ...cinematicClip,...musicInfo,
          durationSeconds: timing.effectiveSeconds,plannedDurationSeconds:scene.durationSeconds,
          ...(timing.extensionSeconds?{timingWarning:cinematicClip&&cinematicClip.cinematicClipDuration<timing.effectiveSeconds?'Approved video is shorter than the recording; final frame held.':timing.message}:{}),
          narration: scene.narration,
          subtitleText: scene.subtitleText ?? scene.narration,
          audioDuration,captionCues:captions.cues,captionTiming:captions.method,
          imagePath: `images/${imageName}`,
          audioPath: `audio/${audioName}`,
          ...(image.id ? { imageAssetId: image.id } : {}),
          ...(voice.id ? { voiceAssetId: voice.id } : {}),
        });
      }

      await this.updateProgress(job, attempt, 20, timeline);

      const srtPath = path.join(outputDir, 'subtitles.srt');
      if (!visualStory) await fs.writeFile(srtPath, this.buildSrt(timeline), 'utf8');

      const assembledPath = path.join(outputDir, '.assembled-output.mp4');
      const mp4Path = path.join(outputDir, 'output.mp4');
      const renderEngine=visualStory?'ffmpeg-visual':process.env.NARRATED_RENDER_ENGINE==='remotion'?'remotion':'ffmpeg-narrated';
      if (visualStory) await renderVisualStory(timeline, project, publicDir, assembledPath);
      else if(renderEngine==='remotion')await this.renderWithRemotion(project, timeline, publicDir, assembledPath,editing.config);
      else await renderNarratedStory(timeline,project,publicDir,assembledPath,editing.config,
        async(done,total)=>this.updateProgress(job,attempt!,20+Math.floor(60*done/total)));
      await this.updateProgress(job, attempt, 85);

      if(hasEditingAudio(editing.config,timeline.length))await mixEditingAudio(assembledPath,mp4Path,timeline,!visualStory,editing);
      else await this.runFfmpeg(['-y','-i',assembledPath,'-c','copy','-movflags','+faststart',mp4Path]);

      await fs.rm(assembledPath,{force:true});
      await this.runFfmpeg(['-v', 'error', '-xerror', '-threads', '1', '-i', mp4Path, '-f', 'null', '-']);
      const ffprobe = await this.runFfprobe([
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_name,width,height,r_frame_rate,codec_type',
        '-of',
        'json',
        mp4Path,
      ]);
      const quality = this.evaluateQuality(
        ffprobe, project.width, project.height, project.fps,
        timeline.reduce((total, scene) => total + scene.durationSeconds, 0), !visualStory||hasEditingAudio(editing.config,timeline.length),
      );
      quality.details.renderEngine=renderEngine;
      quality.details.timing=timeline.filter(t=>t.audioDuration!==undefined).map(t=>({sceneNumber:t.sceneNumber,plannedSeconds:t.plannedDurationSeconds,actualAudioSeconds:t.audioDuration,effectiveSeconds:t.durationSeconds,captionTiming:t.captionTiming,...(t.timingWarning?{warning:t.timingWarning}:{})}));
      if(editing.config.musicMode==='adaptive')quality.details.musicMode='adaptive';
      if (!quality.passed) throw new Error('Rendered video failed quality checks');

      const thumbnailPath = path.join(outputDir, 'thumbnail.jpg');
      const selection=chooseResearchThumbnail(script.content,timeline.map((t,i)=>({sceneId:scenes[i].id,durationSeconds:t.durationSeconds,
        description:[scenes[i].sceneTitle,scenes[i].visualDescription].filter(Boolean).join(' '),
        framing:episodeShot(script.content,scenes[i].id)?.framing})));
      await this.runFfmpeg([
        '-y',...(selection.seconds>0?['-ss',String(selection.seconds)]:[]),
        '-i',
        mp4Path,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        thumbnailPath,
      ]);

      const relativeBase = `projects/${project.id}/renders/${job.id}/output`;
      await job.updateProgress(100);
      await this.prisma.$transaction(async (transaction) => {
        const completed = await transaction.renderJob.updateMany({
          where: { queueJobId: job.id, status: 'RUNNING', attempts: attempt },
          data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), errorMessage: null },
        });
        if (!completed.count) throw new Error('Render job attempt is no longer active');
        const currentScript = await requireApprovedScript(transaction, payload.ownerId, payload.channelId, project.scriptId);
        const currentScenes = await transaction.scriptScene.findMany({
          where: { scriptId: project.scriptId, ownerId: payload.ownerId, channelId: payload.channelId },
          orderBy: { sceneNumber: 'asc' },
        });
        if (currentScript.version !== script.version || currentScenes.length !== timeline.length ||
            currentScenes.some((scene, index) => scene.id !== timeline[index].sceneId || sceneRevision(scene) !== timeline[index].revision)) {
          throw new Error('Script or scenes changed during rendering; approve the new revision and render again');
        }
        if (manifest) {
          const currentAssets = await transaction.mediaAsset.findMany({
            where: { ownerId: payload.ownerId, channelId: payload.channelId, scriptId: script.id, status: 'READY',
              kind: { in: requiredMediaKinds(script.productionMode,hasEpisodeVideo(script.content)?'ltx':undefined) } },
            select: { id: true, sceneId: true, kind: true, relativePath: true, metadata: true },
          });
          selectRenderManifest(currentScenes.map(scene => ({ id: scene.id, revision: sceneRevision(scene) })),
            currentAssets, currentScript.version, currentScript.productionMode, manifest,currentScript.content);
        }
        await transaction.renderOutput.deleteMany({ where: { projectId: project.id } });
        await transaction.renderOutput.createMany({
          data: [
            {
              projectId: project.id,
              type: 'MP4',
              relativePath: `${relativeBase}/output.mp4`,
              mimeType: 'video/mp4',
              durationSeconds: quality.durationSeconds,
              width: project.width,
              height: project.height,
              metadata: quality.details as Prisma.JsonObject,
            },
            {
              projectId: project.id,
              type: 'THUMBNAIL',
              relativePath: `${relativeBase}/thumbnail.jpg`,
              mimeType: 'image/jpeg',
              width: project.width,
              height: project.height,
              metadata: selection,
            },
            ...(!visualStory ? [{
              projectId: project.id,
              type: 'SUBTITLE' as const,
              relativePath: `${relativeBase}/subtitles.srt`,
              mimeType: 'application/x-subrip',
              metadata: {},
            }] : []),
          ],
        });
        await transaction.renderQualityCheck.create({
          data: {
            projectId: project.id,
            passed: quality.passed,
            codec: quality.codec,
            width: quality.width,
            height: quality.height,
            fps: quality.fps,
            durationSeconds: quality.durationSeconds,
            hasVideo: quality.hasVideo,
            hasAudio: quality.hasAudio,
            details: quality.details as Prisma.JsonObject,
          },
        });
        await transaction.renderProject.update({
          where: { id: project.id },
          data: { status: quality.passed ? 'READY' : 'FAILED', errorMessage: quality.passed ? null : 'Quality check failed' },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      return mp4Path;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Render failed';
      if (attempt !== undefined) {
        await this.prisma.$transaction(async (transaction) => {
          const failed = await transaction.renderJob.updateMany({
            where: { queueJobId: job.id, status: 'RUNNING', attempts: attempt },
            data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
          });
          if (failed.count) {
            await transaction.renderProject.update({
              where: { id: payload.projectId },
              data: { status: 'FAILED', errorMessage: message },
            });
          }
        });
      }
      throw error;
    }
  }
}
