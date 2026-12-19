import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';

interface ImageJobPayload {
  assetId: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  characterReferencePaths: string[];
}

interface VoiceJobPayload {
  assetId: string;
  text: string;
  language: string;
  speaker?: string;
  voiceModelPath?: string;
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
    private readonly voiceProvider: EspeakVoiceProvider,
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
      async (job) => this.processImageJob(job),
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
    this.voiceWorker = new Worker<VoiceJobPayload>(
      'voice-generation',
      async (job) => this.processVoiceJob(job),
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
    this.imageWorker.on('failed', async (job, error) => {
      await this.markJobFailed(job?.data.assetId, job?.id, error);
    });
    this.voiceWorker.on('failed', async (job, error) => {
      await this.markJobFailed(job?.data.assetId, job?.id, error);
    });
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
  ) {
    const scene = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    const imagePrompt = this.buildImagePrompt(scene);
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

    const asset = await this.prisma.mediaAsset.create({
      data: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'SCENE_IMAGE',
        status: 'PENDING',
        providerName: 'comfyui',
        providerModel: process.env.COMFYUI_MODEL ?? 'configured-workflow',
        metadata: {
          characterReferencePaths,
        },
      },
    });

    const correlationId = randomUUID();
    const job = await this.imageQueue.add(
      'scene-image',
      {
        assetId: asset.id,
        prompt: imagePrompt,
        negativePrompt:
          'blurry, distorted faces, duplicate limbs, deformed hands, extra fingers, duplicate characters, text, watermark, low resolution, low detail',
        width: 768,
        height: 432,
        characterReferencePaths,
      },
      {
        jobId: randomUUID(),
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
    return this.createMediaJobRecord({
      ownerId,
      channelId,
      scriptId,
      sceneId,
      queueName: 'image-generation',
      queueJobId: job.id!,
      correlationId,
      jobType: 'scene-image',
      assetId: asset.id,
    });
  }

  async requestSceneVoice(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
  ) {
    const scene = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    const script = await this.prisma.script.findFirst({
      where: { id: scriptId, ownerId, channelId },
      select: { language: true },
    });
    const language = script?.language ?? 'en';
    const asset = await this.prisma.mediaAsset.create({
      data: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'VOICE_AUDIO',
        status: 'PENDING',
        providerName: 'espeak-ng',
        providerModel: language,
        metadata: { language, speaker: null },
      },
    });

    const correlationId = randomUUID();
    const job = await this.voiceQueue.add(
      'scene-voice',
      {
        assetId: asset.id,
        text: scene.narration,
        language,
        voiceModelPath: undefined,
      },
      {
        jobId: randomUUID(),
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
    return this.createMediaJobRecord({
      ownerId,
      channelId,
      scriptId,
      sceneId,
      queueName: 'voice-generation',
      queueJobId: job.id!,
      correlationId,
      jobType: 'scene-voice',
      assetId: asset.id,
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
    await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
    });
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
        metadata: result.metadata as never,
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
    await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
    });
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: { status: 'PROCESSING', errorMessage: null },
    });
    await job.updateProgress(20);

    const result = await this.voiceProvider.generate(payload);

    await job.updateProgress(90);
    await this.prisma.mediaAsset.update({
      where: { id: payload.assetId },
      data: {
        status: 'READY',
        relativePath: result.relativePath,
        mimeType: result.mimeType,
        providerName: result.providerName,
        providerModel: result.providerModel,
        metadata: result.metadata as never,
      },
    });
    await this.prisma.mediaJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), errorMessage: null },
    });
    return result.relativePath;
  }

  private async markJobFailed(
    assetId: string | undefined,
    queueJobId: string | undefined,
    error: Error,
  ): Promise<void> {
    if (assetId) {
      await this.prisma.mediaAsset.update({
        where: { id: assetId },
        data: {
          status: 'FAILED',
          errorMessage: error.message,
        },
      });
    }
    if (queueJobId) {
      await this.prisma.mediaJob.updateMany({
        where: { queueJobId },
        data: {
          status: 'FAILED',
          progress: 0,
          errorMessage: error.message,
          completedAt: new Date(),
        },
      });
    }
  }

  private async createMediaJobRecord(input: {
    ownerId: string;
    channelId: string;
    scriptId: string;
    sceneId: string;
    queueName: string;
    queueJobId: string;
    correlationId: string;
    jobType: string;
    assetId: string;
  }) {
    return this.prisma.mediaJob.create({
      data: {
        ownerId: input.ownerId,
        channelId: input.channelId,
        scriptId: input.scriptId,
        sceneId: input.sceneId,
        queueName: input.queueName,
        queueJobId: input.queueJobId,
        correlationId: input.correlationId,
        jobType: input.jobType,
        status: 'QUEUE_PENDING',
        progress: 0,
        payload: { assetId: input.assetId },
        maxAttempts: 3,
      },
    });
  }

  private buildImagePrompt(scene: {
    sceneTitle: string;
    visualDescription: string;
  }): string {
    const visual = scene.visualDescription
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const title = scene.sceneTitle
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const fallback = 'A detailed devotional scene in an ancient Indian temple';
    return [
      'A detailed cinematic Indian devotional animation',
      title || fallback,
      visual || fallback,
      'soft natural lighting',
      'respectful character expressions',
      'consistent poses',
      'Indian clothing and temple architecture',
      '16:9 composition',
      'high detail',
    ].join(', ');
  }

  private async ensureScene(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
  ) {
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: sceneId, ownerId, channelId, scriptId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    return scene;
  }
}
