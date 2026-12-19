import {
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

interface RenderJobPayload {
  projectId: string;
  ownerId: string;
  channelId: string;
}

interface TimelineScene {
  sceneNumber: number;
  sceneTitle: string;
  durationSeconds: number;
  narration: string;
  subtitleText: string;
  imagePath?: string;
  audioPath?: string;
}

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

    await this.prisma.renderProject.update({
      where: { id: projectId },
      data: { status: 'QUEUE_PENDING', errorMessage: null },
    });
    const correlationId = randomUUID();
    const job = await this.queue.add(
      'render-project',
      { projectId, ownerId, channelId },
      {
        jobId: randomUUID(),
        attempts: 2,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    );
    return this.prisma.renderJob.create({
      data: {
        projectId,
        queueJobId: job.id!,
        correlationId,
        status: 'QUEUE_PENDING',
        progress: 0,
        maxAttempts: 2,
      },
    });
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
    });
    if (!output) throw new NotFoundException('Render output not found');
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const absolutePath = path.resolve(storageRoot, ...output.relativePath.split('/'));
    const prefix = path.resolve(storageRoot);
    if (!absolutePath.startsWith(`${prefix}${path.sep}`)) {
      throw new NotFoundException('Invalid render output path');
    }
    return { absolutePath, mimeType: output.mimeType, fileName: path.basename(absolutePath) };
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
    const safe = Math.max(0, Math.floor(seconds));
    const milliseconds = Math.round((seconds - safe) * 1000);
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
      durationSeconds > 0;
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
        streamCount: streams.length,
      },
    };
  }

  private async processRender(job: Job<RenderJobPayload>): Promise<string> {
    const payload = job.data;
    await this.prisma.renderJob.updateMany({
      where: { queueJobId: job.id },
      data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date() },
    });
    await this.prisma.renderProject.update({
      where: { id: payload.projectId },
      data: { status: 'RENDERING', errorMessage: null },
    });

    try {
      const project = await this.prisma.renderProject.findUnique({
        where: { id: payload.projectId },
      });
      if (!project) throw new NotFoundException('Render project not found');

      const storageRoot =
        process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
      const projectDir = path.join(storageRoot, 'projects', project.id);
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
          take: 1,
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
          take: 1,
        });

        let imagePath: string | undefined;
        if (imageAssets[0]?.relativePath) {
          const source = path.resolve(storageRoot, ...imageAssets[0].relativePath.split('/'));
          try {
            await fs.access(source);
            const targetName = `scene-${scene.sceneNumber}.png`;
            await fs.copyFile(source, path.join(publicDir, 'images', targetName));
            imagePath = `images/${targetName}`;
          } catch {
            imagePath = undefined;
          }
        }

        let audioPath: string | undefined;
        if (voiceAssets[0]?.relativePath) {
          const source = path.resolve(storageRoot, ...voiceAssets[0].relativePath.split('/'));
          try {
            await fs.access(source);
            const targetName = `scene-${scene.sceneNumber}.wav`;
            await fs.copyFile(source, path.join(publicDir, 'audio', targetName));
            audioPath = `audio/${targetName}`;
          } catch {
            audioPath = undefined;
          }
        }

        timeline.push({
          sceneNumber: scene.sceneNumber,
          sceneTitle: scene.sceneTitle,
          durationSeconds: scene.durationSeconds,
          narration: scene.narration,
          subtitleText: scene.subtitleText ?? scene.narration,
          imagePath,
          audioPath,
        });
      }

      await this.prisma.renderProject.update({
        where: { id: project.id },
        data: { timeline: timeline as unknown as never, status: 'RENDERING' },
      });
      await job.updateProgress(20);

      const srtPath = path.join(outputDir, 'subtitles.srt');
      await fs.writeFile(srtPath, this.buildSrt(timeline), 'utf8');

      const remotionTempPath = path.join(outputDir, '.remotion-output.mp4');
      const mp4Path = path.join(outputDir, 'output.mp4');
      await this.renderWithRemotion(project, timeline, publicDir, remotionTempPath);
      await job.updateProgress(85);

      await this.runFfmpeg([
        '-y',
        '-i',
        remotionTempPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-vf',
        `subtitles=${srtPath}`,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-shortest',
        mp4Path,
      ]);

      const ffprobe = await this.runFfprobe([
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_name,width,height,r_frame_rate,codec_type',
        '-of',
        'json',
        mp4Path,
      ]);
      const quality = this.evaluateQuality(ffprobe, project.width, project.height);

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

      const relativeBase = `projects/${project.id}/output`;
      await this.prisma.$transaction(async (transaction) => {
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
      });

      await job.updateProgress(100);
      return mp4Path;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Render failed';
      await this.prisma.renderProject.update({
        where: { id: payload.projectId },
        data: { status: 'FAILED', errorMessage: message },
      });
      await this.prisma.renderJob.updateMany({
        where: { queueJobId: job.id },
        data: { status: 'FAILED', progress: 0, errorMessage: message, completedAt: new Date() },
      });
      throw error;
    }
  }
}
