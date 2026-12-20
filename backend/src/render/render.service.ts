import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isApprovedAsset, requireApprovedScript, sceneRevision } from '../common/production-prerequisites';

interface RenderJobPayload {
  projectId: string;
  ownerId: string;
  channelId: string;
}

type TimelineScene = {
  sceneNumber: number;
  sceneTitle: string;
  durationSeconds: number;
  narration: string;
  subtitleText: string;
  imagePath: string;
  audioPath: string;
  sceneId: string;
  revision: string;
};

@Injectable()
export class RenderService implements OnModuleInit, OnModuleDestroy {
  readonly queue: Queue<RenderJobPayload>;
  private readonly connection: Redis;
  private worker?: Worker<RenderJobPayload>;

  constructor(private readonly prisma: PrismaService) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    this.queue = new Queue<RenderJobPayload>('video-render', {
      connection: this.connection,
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
    await Promise.all([
      this.worker?.close(),
      this.queue.close(),
      this.connection.quit(),
    ]);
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
          ? { width: 1280, height: 720 }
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
    await requireApprovedScript(this.prisma, ownerId, channelId, project.scriptId);

    const correlationId = randomUUID();
    const queueJobId = randomUUID();
    const record = await this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.renderProject.updateMany({
        where: { id: projectId, ownerId, channelId, status: { notIn: ['QUEUE_PENDING', 'RENDERING'] } },
        data: { status: 'QUEUE_PENDING', errorMessage: null },
      });
      if (!claimed.count) throw new ConflictException('Render is already queued or running');
      return transaction.renderJob.create({
        data: {
          projectId,
          queueJobId,
          correlationId,
          status: 'QUEUE_PENDING',
          progress: 0,
          maxAttempts: 1,
        },
      });
    });
    try {
      await this.queue.add('render-project', { projectId, ownerId, channelId }, {
        jobId: queueJobId,
        attempts: 1,
        removeOnComplete: false,
        removeOnFail: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to enqueue render';
      await this.prisma.$transaction(async (transaction) => {
        const failed = await transaction.renderJob.updateMany({
          where: { queueJobId, status: 'QUEUE_PENDING' },
          data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
        });
        if (failed.count) {
          await transaction.renderProject.updateMany({
            where: { id: projectId, status: 'QUEUE_PENDING' },
            data: { status: 'FAILED', errorMessage: message },
          });
        }
      });
      throw error;
    }
    return record;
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
    const root = await fs.realpath(storageRoot);
    const candidate = path.resolve(root, relativePath);
    if (!candidate.startsWith(`${root}${path.sep}`)) {
      throw new Error('Invalid storage path');
    }
    const resolved = await fs.realpath(candidate);
    if (!resolved.startsWith(`${root}${path.sep}`)) {
      throw new Error('Storage path resolves outside storage root');
    }
    return resolved;
  }

  private async updateProgress(job: Job<RenderJobPayload>, progress: number): Promise<void> {
    await this.prisma.renderJob.updateMany({
      where: { queueJobId: job.id },
      data: { progress },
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
        fps: project.fps,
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
        fps: project.fps,
      },
    });
  }

  private buildSrt(timeline: TimelineScene[]): string {
    let cursor = 0;
    return timeline.map((scene, index) => {
      const start = cursor;
      cursor += scene.durationSeconds;
      return [
        String(index + 1),
        `${this.formatSrtTime(start)} --> ${this.formatSrtTime(cursor)}`,
        scene.subtitleText || scene.narration,
        '',
      ].join('\n');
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
      Boolean(audio) &&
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
        streamCount: streams.length,
      },
    };
  }

  private async processRender(job: Job<RenderJobPayload>): Promise<string> {
    const payload = job.data;
    let claimed = false;
    try {
      const started = await this.prisma.renderJob.updateMany({
        where: { queueJobId: job.id, projectId: payload.projectId, status: 'QUEUE_PENDING' },
        data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
      });
      if (!started.count) throw new Error('Render job is not queued');
      claimed = true;
      await this.prisma.renderProject.update({
        where: { id: payload.projectId },
        data: { status: 'RENDERING', errorMessage: null },
      });
      const project = await this.prisma.renderProject.findUnique({
        where: { id: payload.projectId },
      });
      if (!project) throw new NotFoundException('Render project not found');
      const script = await requireApprovedScript(this.prisma, payload.ownerId, payload.channelId, project.scriptId);

      const storageRoot =
        process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
      if (!job.id) throw new Error('Render job ID is missing');
      const projectDir = path.join(storageRoot, 'projects', project.id, 'renders', job.id);
      const publicDir = path.join(projectDir, 'public');
      const outputDir = path.join(projectDir, 'output');
      await fs.mkdir(path.join(publicDir, 'images'), { recursive: true });
      await fs.mkdir(path.join(publicDir, 'audio'), { recursive: true });
      await fs.mkdir(outputDir, { recursive: true });

      const scenes = await this.prisma.scriptScene.findMany({
        where: { scriptId: project.scriptId, ownerId: payload.ownerId, channelId: payload.channelId },
        orderBy: { sceneNumber: 'asc' },
      });
      if (!scenes.length) throw new Error('Script has no scene breakdown');

      const timeline: TimelineScene[] = [];
      for (const scene of scenes) {
        if (!Number.isInteger(scene.durationSeconds) || scene.durationSeconds <= 0) {
          throw new Error(`Scene ${scene.sceneNumber} has an invalid duration`);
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

        const revision = sceneRevision(scene);
        const image = imageAssets.find((asset) => isApprovedAsset(asset.metadata, script.version, revision));
        const voice = voiceAssets.find((asset) => isApprovedAsset(asset.metadata, script.version, revision));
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
        if (audioDuration > scene.durationSeconds + 0.05) {
          throw new Error(`Scene ${scene.sceneNumber} voice audio exceeds its duration`);
        }
        const imageName = `scene-${scene.sceneNumber}${path.extname(imageSource)}`;
        const audioName = `scene-${scene.sceneNumber}${path.extname(audioSource)}`;
        await fs.copyFile(imageSource, path.join(publicDir, 'images', imageName));
        await fs.copyFile(audioSource, path.join(publicDir, 'audio', audioName));

        timeline.push({
          sceneNumber: scene.sceneNumber,
          sceneId: scene.id,
          revision,
          sceneTitle: scene.sceneTitle,
          durationSeconds: scene.durationSeconds,
          narration: scene.narration,
          subtitleText: scene.subtitleText ?? scene.narration,
          imagePath: `images/${imageName}`,
          audioPath: `audio/${audioName}`,
        });
      }

      await this.prisma.renderProject.update({
        where: { id: project.id },
        data: { timeline, status: 'RENDERING' },
      });
      await this.updateProgress(job, 20);

      const srtPath = path.join(outputDir, 'subtitles.srt');
      await fs.writeFile(srtPath, this.buildSrt(timeline), 'utf8');

      const remotionTempPath = path.join(outputDir, '.remotion-output.mp4');
      const mp4Path = path.join(outputDir, 'output.mp4');
      await this.renderWithRemotion(project, timeline, publicDir, remotionTempPath);
      await this.updateProgress(job, 85);

      await this.runFfmpeg([
        '-y',
        '-i',
        remotionTempPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        mp4Path,
      ]);

      await this.runFfmpeg(['-v', 'error', '-xerror', '-i', mp4Path, '-f', 'null', '-']);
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
        timeline.reduce((total, scene) => total + scene.durationSeconds, 0),
      );
      if (!quality.passed) throw new Error('Rendered video failed quality checks');

      const thumbnailPath = path.join(outputDir, 'thumbnail.jpg');
      await this.runFfmpeg([
        '-y',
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
        const currentScript = await requireApprovedScript(transaction, payload.ownerId, payload.channelId, project.scriptId);
        const currentScenes = await transaction.scriptScene.findMany({
          where: { scriptId: project.scriptId, ownerId: payload.ownerId, channelId: payload.channelId },
          orderBy: { sceneNumber: 'asc' },
        });
        if (currentScript.version !== script.version || currentScenes.length !== timeline.length ||
            currentScenes.some((scene, index) => scene.id !== timeline[index].sceneId || sceneRevision(scene) !== timeline[index].revision)) {
          throw new Error('Script or scenes changed during rendering; approve the new revision and render again');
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
              metadata: {},
            },
            {
              projectId: project.id,
              type: 'SUBTITLE',
              relativePath: `${relativeBase}/subtitles.srt`,
              mimeType: 'application/x-subrip',
              metadata: {},
            },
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
        await transaction.renderJob.updateMany({
          where: { queueJobId: job.id },
          data: {
            status: 'COMPLETED',
            progress: 100,
            completedAt: new Date(),
            errorMessage: null,
          },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

      return mp4Path;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Render failed';
      if (claimed) {
        await this.prisma.$transaction(async (transaction) => {
          await transaction.renderProject.update({
            where: { id: payload.projectId },
            data: { status: 'FAILED', errorMessage: message },
          });
          await transaction.renderJob.updateMany({
            where: { queueJobId: job.id },
            data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
          });
        });
      }
      throw error;
    }
  }
}
