import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker, Job, JobsOptions } from 'bullmq';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { VisualPromptService } from './visual-prompt.service';
import { VoiceRegistryService } from './voice-registry.service';
import { normalizeVoiceLanguage } from './voice-language';
import { requireApprovedScript, sceneRevision } from '../common/production-prerequisites';

interface ImageJobPayload {
  assetId: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  characterReferencePaths: string[];
  promptInstructions?: string;
  promptModel?: string;
  seed?: number;
  scriptVersion?: number;
  sceneRevision?: string;
}

interface VoiceJobPayload {
  assetId: string;
  text: string;
  language: string;
  speaker?: string;
  voiceModelPath?: string;
  providerName?: string;
  scriptVersion?: number;
  sceneRevision?: string;
}

@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  readonly imageQueue: Queue<ImageJobPayload>;
  readonly voiceQueue: Queue<VoiceJobPayload>;
  private readonly connection: Redis;
  private imageWorker?: Worker<ImageJobPayload>;
  private voiceWorker?: Worker<VoiceJobPayload>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly imageProvider: ComfyUiImageProvider,
    private readonly voices: VoiceRegistryService,
    private readonly visualPrompts: VisualPromptService,
  ) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    this.imageQueue = new Queue<ImageJobPayload>('image-generation', {
      connection: this.connection,
    });
    this.voiceQueue = new Queue<VoiceJobPayload>('voice-generation', {
      connection: this.connection,
    });
  }

  async onModuleInit(): Promise<void> {
    this.imageWorker = new Worker<ImageJobPayload>(
      'image-generation',
      async (job) => {
        try {
          return await this.processImageJob(job);
        } catch (error) {
          await this.markJobFailed(job, error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      },
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
    this.voiceWorker = new Worker<VoiceJobPayload>(
      'voice-generation',
      async (job) => {
        try {
          return await this.processVoiceJob(job);
        } catch (error) {
          await this.markJobFailed(job, error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      },
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.imageWorker?.close(),
      this.voiceWorker?.close(),
      this.imageQueue.close(),
      this.voiceQueue.close(),
      this.connection.quit(),
    ]);
  }

  async requestSceneImage(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
    seed?: number,
  ) {
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, ownerId },
      include: { settings: true },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    if (!['16:9', '9:16'].includes(channel.preferredAspectRatio)) {
      throw new BadRequestException('Image generation supports 16:9 landscape and 9:16 portrait channel formats');
    }
    const imagePrompt = await this.visualPrompts.generate(channel, scene);
    const characters = await this.prisma.character.findMany({
      where: {
        ownerId,
        channelId,
        id: { in: scene.characterIds },
      },
      include: {
        versions: {
          where: { approved: true },
          include: { assets: true },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    const characterReferencePaths = characters
      .flatMap((character) => character.versions[0]?.assets ?? [])
      .filter((asset) => asset.relativePath)
      .map((asset) => asset.relativePath);

    const metadata = {
      characterReferencePaths,
      generationPrompt: imagePrompt.prompt,
      promptInstructions: imagePrompt.instructions,
      promptModel: imagePrompt.model,
      referenceConditioning: false,
      scriptVersion: script.version,
      sceneRevision: sceneRevision(scene),
    };
    return this.dispatchMediaJob<ImageJobPayload>({
      ownerId, channelId, scriptId, sceneId,
      queueName: 'image-generation',
      jobType: 'scene-image',
      inputKey: JSON.stringify({ version: script.version, revision: sceneRevision(scene), seed: seed ?? null }),
      assetData: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'SCENE_IMAGE',
        status: 'PENDING',
        providerName: 'comfyui',
        providerModel: process.env.COMFYUI_MODEL ?? 'configured-workflow',
        metadata,
      },
      addJob: (payload, options) => this.imageQueue.add('scene-image', payload, options),
      payload: (assetId) => ({
        assetId,
        prompt: imagePrompt.prompt,
        promptInstructions: imagePrompt.instructions,
        promptModel: imagePrompt.model,
        negativePrompt:
          'blurry, distorted faces, duplicate limbs, deformed hands, extra fingers, duplicate characters, text, watermark, low resolution, low detail',
        width: channel.preferredAspectRatio === '9:16' ? 432 : 768,
        height: channel.preferredAspectRatio === '9:16' ? 768 : 432,
        characterReferencePaths,
        seed,
        scriptVersion: script.version,
        sceneRevision: sceneRevision(scene),
      }),
      backoff: 30_000,
    });
  }

  async requestSceneVoice(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
  ) {
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, ownerId },
      select: { language: true },
    });
    if (!script || !channel) throw new NotFoundException('Script or channel not found');
    const language = normalizeVoiceLanguage(channel.language);
    if (normalizeVoiceLanguage(script.language) !== language) {
      throw new BadRequestException('Script language does not match the channel language');
    }
    const provider = await this.voices.select(language);
    return this.dispatchMediaJob<VoiceJobPayload>({
      ownerId, channelId, scriptId, sceneId,
      queueName: 'voice-generation',
      jobType: 'scene-voice',
      inputKey: JSON.stringify({ version: script.version, revision: sceneRevision(scene), provider: provider.name, language }),
      assetData: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'VOICE_AUDIO',
        status: 'PENDING',
        providerName: provider.name,
        providerModel: language,
        metadata: { language, speaker: null, scriptVersion: script.version, sceneRevision: sceneRevision(scene) },
      },
      addJob: (payload, options) => this.voiceQueue.add('scene-voice', payload, options),
      payload: (assetId) => ({
        assetId,
        text: scene.narration,
        language,
        providerName: provider.name,
        scriptVersion: script.version,
        sceneRevision: sceneRevision(scene),
        voiceModelPath: undefined,
      }),
      backoff: 10_000,
    });
  }

  async jobs(ownerId: string, channelId: string, sceneId?: string) {
    return this.prisma.mediaJob.findMany({
      where: {
        ownerId,
        channelId,
        ...(sceneId ? { sceneId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async assets(ownerId: string, channelId: string, sceneId?: string) {
    return this.prisma.mediaAsset.findMany({
      where: {
        ownerId,
        channelId,
        ...(sceneId ? { sceneId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveAsset(ownerId: string, channelId: string, assetId: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, ownerId, channelId, status: 'READY' },
    });
    if (!asset?.scriptId || !asset.sceneId) throw new NotFoundException('Ready scene asset not found');
    const script = await requireApprovedScript(this.prisma, ownerId, channelId, asset.scriptId);
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: asset.sceneId, scriptId: asset.scriptId, ownerId, channelId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    const metadata = asset.metadata;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) ||
        metadata.scriptVersion !== script.version || metadata.sceneRevision !== sceneRevision(scene)) {
      throw new BadRequestException('Asset has missing or stale input revision; generate a new asset');
    }
    const updated = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, ownerId, channelId, status: 'READY', updatedAt: asset.updatedAt },
      data: {
        metadata: {
          ...metadata,
          review: { status: 'APPROVED', reviewerId: ownerId, reviewedAt: new Date().toISOString() },
        } as Prisma.InputJsonObject,
      },
    });
    if (!updated.count) throw new BadRequestException('Asset changed during review; refresh and try again');
    return { id: asset.id, status: 'APPROVED' };
  }

  async getAssetFile(ownerId: string, channelId: string, assetId: string): Promise<{
    absolutePath: string;
    mimeType: string;
    fileName: string;
  }> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, ownerId, channelId, status: 'READY' },
    });
    if (!asset?.relativePath) {
      throw new NotFoundException('Generated media asset not found');
    }

    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const normalizedRelative = asset.relativePath.replace(/\\/g, '/');
    if (
      normalizedRelative.startsWith('/') ||
      normalizedRelative.includes('../') ||
      /^[A-Za-z]:/.test(normalizedRelative)
    ) {
      throw new BadRequestException('Invalid media asset path');
    }

    const absolutePath = path.resolve(storageRoot, ...normalizedRelative.split('/'));
    const storagePrefix = path.resolve(storageRoot);
    if (
      absolutePath !== storagePrefix &&
      !absolutePath.startsWith(`${storagePrefix}${path.sep}`)
    ) {
      throw new BadRequestException('Invalid media asset path');
    }

    try {
      await fs.access(absolutePath);
    } catch {
      throw new NotFoundException('Generated media file is missing');
    }

    return {
      absolutePath,
      mimeType: asset.mimeType ?? 'application/octet-stream',
      fileName: path.basename(absolutePath),
    };
  }

  private async processImageJob(job: Job<ImageJobPayload>): Promise<string> {
    const payload = job.data;
    const started = await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id, status: 'QUEUE_PENDING' },
      data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
    });
    if (!started.count) throw new Error('Media job is not queued');
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: { status: 'PROCESSING', errorMessage: null },
    });
    await job.updateProgress(20);

    const result = await this.imageProvider.generate({
      prompt: payload.prompt,
      negativePrompt: payload.negativePrompt,
      width: payload.width,
      height: payload.height,
      characterReferencePaths: payload.characterReferencePaths,
      seed: payload.seed,
    });

    await job.updateProgress(90);
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: {
        status: 'READY',
        relativePath: result.relativePath,
        mimeType: result.mimeType,
        providerName: result.providerName,
        providerModel: result.providerModel,
        metadata: {
          ...result.metadata,
          generationPrompt: payload.prompt,
          promptInstructions: payload.promptInstructions ?? null,
          promptModel: payload.promptModel ?? null,
          characterReferencePaths: payload.characterReferencePaths,
          referenceConditioning: false,
          scriptVersion: payload.scriptVersion ?? null,
          sceneRevision: payload.sceneRevision ?? null,
        } as never,
      },
    });
    await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), errorMessage: null },
    });
    return result.relativePath;
  }

  private async processVoiceJob(job: Job<VoiceJobPayload>): Promise<string> {
    const payload = job.data;
    const started = await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id, status: 'QUEUE_PENDING' },
      data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
    });
    if (!started.count) throw new Error('Media job is not queued');
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: { status: 'PROCESSING', errorMessage: null },
    });
    await job.updateProgress(20);

    const provider = await this.voices.select(payload.language, payload.providerName ?? 'espeak-ng');
    const result = await provider.generate(payload);

    await job.updateProgress(90);
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: {
        status: 'READY',
        relativePath: result.relativePath,
        mimeType: result.mimeType,
        providerName: result.providerName,
        providerModel: result.providerModel,
        metadata: {
          ...result.metadata,
          scriptVersion: payload.scriptVersion ?? null,
          sceneRevision: payload.sceneRevision ?? null,
        } as never,
      },
    });
    await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), errorMessage: null },
    });
    return result.relativePath;
  }

  private async markJobFailed(job: Job<ImageJobPayload | VoiceJobPayload> | undefined, error: Error): Promise<void> {
    if (!job) return;
    const retrying = job.attemptsMade + 1 < (job.opts.attempts ?? 1);
    if (job.id) {
      const failed = await this.prisma.mediaJob.updateMany({
        where: { queueJobId: job.id, status: 'RUNNING' },
        data: {
          status: retrying ? 'QUEUE_PENDING' : 'FAILED',
          progress: 0,
          errorMessage: retrying ? `Retrying: ${error.message}` : error.message,
          completedAt: retrying ? null : new Date(),
        },
      });
      if (failed.count && job.data.assetId) {
        await this.prisma.mediaAsset.update({
          where: { id: job.data.assetId },
          data: { status: retrying ? 'PENDING' : 'FAILED', errorMessage: error.message },
        });
      }
    }
  }

  private async dispatchMediaJob<T extends ImageJobPayload | VoiceJobPayload>(input: {
    ownerId: string;
    channelId: string;
    scriptId: string;
    sceneId: string;
    queueName: string;
    jobType: string;
    inputKey: string;
    assetData: Prisma.MediaAssetUncheckedCreateInput;
    addJob: (payload: T, options: JobsOptions) => Promise<unknown>;
    payload: (assetId: string) => T;
    backoff: number;
  }) {
    const queueJobId = randomUUID();
    const createRecord = () => this.prisma.$transaction(async (transaction) => {
      const active = await transaction.mediaJob.findFirst({
        where: { ownerId: input.ownerId, channelId: input.channelId, sceneId: input.sceneId,
          jobType: input.jobType, status: { in: ['QUEUE_PENDING', 'RUNNING'] } },
      });
      if (active) {
        const payload = active.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.inputKey !== input.inputKey) {
          throw new ConflictException('A different generation is already queued for this scene');
        }
        return { record: active, assetId: null };
      }
      const asset = await transaction.mediaAsset.create({ data: input.assetData });
      const record = await transaction.mediaJob.create({
        data: {
          ownerId: input.ownerId, channelId: input.channelId, scriptId: input.scriptId, sceneId: input.sceneId,
          queueName: input.queueName, queueJobId, correlationId: randomUUID(), jobType: input.jobType,
          status: 'QUEUE_PENDING', progress: 0, payload: { assetId: asset.id, inputKey: input.inputKey }, maxAttempts: 3,
        },
      });
      return { record, assetId: asset.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    let result: Awaited<ReturnType<typeof createRecord>>;
    for (let attempt = 0; ; attempt += 1) {
      try {
        result = await createRecord();
        break;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error;
        if (attempt >= 2) throw new ConflictException('Concurrent generation request; please retry');
      }
    }
    if (!result.assetId) return result.record;
    try {
      await input.addJob(input.payload(result.assetId), {
        jobId: queueJobId, attempts: 3, backoff: { type: 'exponential', delay: input.backoff },
        removeOnComplete: false, removeOnFail: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Queue dispatch failed';
      await this.prisma.$transaction(async (transaction) => {
        const failed = await transaction.mediaJob.updateMany({
          where: { queueJobId, status: 'QUEUE_PENDING' },
          data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
        });
        if (failed.count) await transaction.mediaAsset.update({
          where: { id: result.assetId! },
          data: { status: 'FAILED', errorMessage: message },
        });
      });
      throw error;
    }
    return result.record;
  }

  private async ensureScene(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
  ) {
    const script = await requireApprovedScript(this.prisma, ownerId, channelId, scriptId);
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: sceneId, ownerId, channelId, scriptId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    return { scene, script };
  }
}
