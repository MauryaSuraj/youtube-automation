import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Queue, JobsOptions } from 'bullmq';
import Redis from 'ioredis';
import { MediaJobStatus, QueueDispatch } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class QueueDispatchService implements OnModuleInit, OnModuleDestroy {
  private readonly reconcileDelayMs = 60_000;
  private readonly missingMessage = 'Queue entry is missing; check active provider or render work before recovery';
  private readonly retryMessage = 'Queue entry is missing; never-started job recovery will retry';
  private readonly terminalMessage = 'Queue entry ended but the database job is still active; inspect it before recovery';
  private readonly waitingMessage = 'Queue entry is not active but the database job is running; inspect it before recovery';
  private readonly logger = new Logger(QueueDispatchService.name);
  private readonly connection: Redis;
  private readonly queues: Map<string, Queue>;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;
  private legacyMediaCursor?: string;
  private legacyRenderCursor?: string;

  constructor(private readonly prisma: PrismaService) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 3_000,
      commandTimeout: 5_000,
    });
    this.connection.on('error', (error) => this.logger.error(`Dispatch Redis connection: ${error.message}`));
    this.queues = new Map(
      ['image-generation', 'voice-generation', 'video-generation', 'video-render'].map((name) => {
        const queue = new Queue(name, { connection: this.connection });
        queue.on('error', (error) => this.logger.error(`Dispatch queue ${name}: ${error.message}`));
        return [name, queue];
      }),
    );
  }

  onModuleInit(): void {
    this.timer = setInterval(() => this.wake(), 5_000);
    this.wake();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.connection.disconnect();
  }

  wake(): void {
    if (this.stopping || this.running) return;
    this.running = this.dispatchPending()
      .then(() => this.reconcileDispatched())
      .then(() => this.reconcileLegacy())
      .catch((error: unknown) => this.logger.error(
        `Queue dispatch scan failed: ${error instanceof Error ? error.message : String(error)}`,
      ))
      .finally(() => { this.running = undefined; });
  }

  async requireInactiveEntry(queueName: string, queueJobId: string): Promise<void> {
    const queue = this.queues.get(queueName);
    if (!queue) throw new ConflictException('Unknown queue; investigate this job manually');
    if (this.connection.status !== 'ready') {
      throw new ServiceUnavailableException('Redis is unavailable; the job was not changed');
    }
    let state: string;
    try {
      const job = await queue.getJob(queueJobId);
      state = job ? await job.getState() : 'missing';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ServiceUnavailableException(`Could not check the queue; the job was not changed: ${message}`);
    }
    if (!['missing', 'completed', 'failed'].includes(state)) {
      throw new ConflictException(`Queue entry is ${state}; stop and verify the worker before recovery`);
    }
  }

  private async dispatchPending(): Promise<void> {
    const records = await this.prisma.queueDispatch.findMany({
      where: { dispatchedAt: null, nextAttemptAt: { lte: new Date() } },
      include: { mediaJob: { select: { status: true } }, renderJob: { select: { status: true } } },
      orderBy: { createdAt: 'asc' },
      take: 25,
    });
    for (const record of records) {
      if (this.stopping) return;
      const status = record.mediaJob?.status ?? record.renderJob?.status;
      if (status !== 'QUEUE_PENDING') {
        await this.prisma.queueDispatch.updateMany({
          where: { id: record.id, dispatchedAt: null },
          data: { dispatchedAt: new Date(), lastError: `Dispatch skipped: job is ${status ?? 'missing'}` },
        });
        continue;
      }
      await this.dispatch(record);
    }
  }

  private async dispatch(record: QueueDispatch): Promise<void> {
    try {
      const queue = this.queues.get(record.queueName);
      if (!queue) throw new Error(`Unknown queue: ${record.queueName}`);
      if (this.connection.status !== 'ready') throw new Error('Redis is not ready');
      await queue.add(record.jobName, record.payload, this.jobOptions(record));
      await this.prisma.$transaction(async (transaction) => {
        await transaction.queueDispatch.updateMany({
          where: { id: record.id, dispatchedAt: null },
          data: { dispatchedAt: new Date(), lastError: null, nextAttemptAt: new Date(Date.now() + this.reconcileDelayMs) },
        });
        if (record.mediaJobId) await transaction.mediaJob.updateMany({
          where: { id: record.mediaJobId, status: 'QUEUE_PENDING', attempts: 0 },
          data: { errorMessage: null },
        });
        if (record.renderJobId) await transaction.renderJob.updateMany({
          where: { id: record.renderJobId, status: 'QUEUE_PENDING', attempts: 0 },
          data: { errorMessage: null },
        });
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = `Queue dispatch delayed; retrying: ${detail}`;
      const delay = Math.min(60_000, 1_000 * 2 ** Math.min(record.attempts, 6));
      this.logger.warn(`${record.queueName} ${record.queueJobId}: ${message}`);
      await this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.queueDispatch.updateMany({
          where: { id: record.id, dispatchedAt: null },
          data: {
            attempts: { increment: 1 },
            lastError: detail,
            nextAttemptAt: new Date(Date.now() + delay),
          },
        });
        if (!updated.count) return;
        if (record.mediaJobId) await transaction.mediaJob.updateMany({
          where: { id: record.mediaJobId, status: 'QUEUE_PENDING', attempts: 0 },
          data: { errorMessage: message },
        });
        if (record.renderJobId) await transaction.renderJob.updateMany({
          where: { id: record.renderJobId, status: 'QUEUE_PENDING', attempts: 0 },
          data: { errorMessage: message },
        });
      });
    }
  }

  private jobOptions(record: QueueDispatch): JobsOptions {
    const options: JobsOptions = {
      jobId: record.queueJobId,
      attempts: record.maxAttempts,
      removeOnComplete: false,
      removeOnFail: false,
    };
    if (record.backoffMs !== null) options.backoff = { type: 'exponential', delay: record.backoffMs };
    return options;
  }

  private async reconcileDispatched(): Promise<void> {
    if (this.connection.status !== 'ready') return;
    const records = await this.prisma.queueDispatch.findMany({
      where: {
        dispatchedAt: { not: null },
        nextAttemptAt: { lte: new Date() },
        OR: [
          { mediaJob: { is: { status: { in: ['QUEUE_PENDING', 'RUNNING'] } } } },
          { renderJob: { is: { status: { in: ['QUEUE_PENDING', 'RUNNING'] } } } },
        ],
      },
      include: {
        mediaJob: { select: { status: true, attempts: true } },
        renderJob: { select: { status: true, attempts: true } },
      },
      orderBy: { nextAttemptAt: 'asc' },
      take: 25,
    });
    for (const record of records) {
      if (this.stopping) return;
      try {
        const queue = this.queues.get(record.queueName);
        if (!queue) throw new Error(`Unknown queue: ${record.queueName}`);
        const job = await queue.getJob(record.queueJobId);
        let message: string | null = null;
        if (!job) {
          const target = record.mediaJob ?? record.renderJob;
          if (target?.status === 'QUEUE_PENDING' && target.attempts === 0) {
            // Durable outbox payload + stable queue ID + worker DB claim means this is safe
            // only before a worker has ever begun the job. Never replay uncertain GPU/upload work.
            const pending = record.mediaJobId
              ? await this.prisma.mediaJob.findFirst({ where: { id: record.mediaJobId, status: 'QUEUE_PENDING', attempts: 0 }, select: { id: true } })
              : record.renderJobId
                ? await this.prisma.renderJob.findFirst({ where: { id: record.renderJobId, status: 'QUEUE_PENDING', attempts: 0 }, select: { id: true } })
                : null;
            if (!pending) continue;
            try {
              await queue.add(record.jobName, record.payload, this.jobOptions(record));
              this.logger.warn(`Restored never-started queue entry ${record.queueJobId}`);
            } catch (error) {
              this.logger.warn(`Queue recovery failed: ${error instanceof Error ? error.message : String(error)}`);
              message = this.retryMessage;
            }
          } else {
            message = this.missingMessage;
          }
        } else {
          message = this.queueStateProblem(await job.getState(), record.mediaJob?.status ?? record.renderJob?.status);
        }
        await this.prisma.$transaction(async (transaction) => {
          const updated = await transaction.queueDispatch.updateMany({
            where: { id: record.id, dispatchedAt: record.dispatchedAt },
            data: { nextAttemptAt: new Date(Date.now() + this.reconcileDelayMs) },
          });
          if (!updated.count) return;
          const where = this.reconciliationFilter(message);
          if (record.mediaJobId && record.mediaJob) await transaction.mediaJob.updateMany({
            where: { ...where, id: record.mediaJobId, status: record.mediaJob.status }, data: { errorMessage: message },
          });
          if (record.renderJobId && record.renderJob) await transaction.renderJob.updateMany({
            where: { ...where, id: record.renderJobId, status: record.renderJob.status }, data: { errorMessage: message },
          });
        });
      } catch (error) {
        this.logger.error(`Queue reconciliation failed for ${record.queueJobId}: ${error instanceof Error ? error.message : String(error)}`);
        await this.prisma.queueDispatch.updateMany({
          where: { id: record.id, dispatchedAt: record.dispatchedAt },
          data: { nextAttemptAt: new Date(Date.now() + this.reconcileDelayMs) },
        });
      }
    }
  }

  private reconciliationFilter(message: string | null) {
    const messages = [this.missingMessage, this.retryMessage, this.terminalMessage, this.waitingMessage];
    return {
      status: { in: [MediaJobStatus.QUEUE_PENDING, MediaJobStatus.RUNNING] },
      OR: message
        ? [{ errorMessage: null }, { errorMessage: { in: messages.filter((value) => value !== message) } }]
        : [{ errorMessage: { in: messages } }],
    };
  }

  private queueStateProblem(state: string, databaseStatus?: MediaJobStatus): string | null {
    if (state === 'unknown') return this.missingMessage;
    if (state === 'failed' || state === 'completed') return this.terminalMessage;
    if (databaseStatus === 'RUNNING' && ['waiting', 'delayed', 'waiting-children'].includes(state)) {
      return this.waitingMessage;
    }
    return null;
  }

  private async reconcileLegacy(): Promise<void> {
    if (this.connection.status !== 'ready' || this.stopping) return;
    const media = await this.prisma.mediaJob.findMany({
      where: {
        dispatch: { is: null }, status: { in: ['QUEUE_PENDING', 'RUNNING'] },
        ...(this.legacyMediaCursor ? { id: { gt: this.legacyMediaCursor } } : {}),
      },
      select: { id: true, queueName: true, queueJobId: true, status: true },
      orderBy: { id: 'asc' }, take: 25,
    });
    this.legacyMediaCursor = media.length ? media[media.length - 1].id : undefined;
    const renders = await this.prisma.renderJob.findMany({
      where: {
        dispatch: { is: null }, status: { in: ['QUEUE_PENDING', 'RUNNING'] },
        ...(this.legacyRenderCursor ? { id: { gt: this.legacyRenderCursor } } : {}),
      },
      select: { id: true, queueJobId: true, status: true },
      orderBy: { id: 'asc' }, take: 25,
    });
    this.legacyRenderCursor = renders.length ? renders[renders.length - 1].id : undefined;
    for (const item of [
      ...media.map((job) => ({ ...job, kind: 'media' as const })),
      ...renders.map((job) => ({ ...job, queueName: 'video-render', kind: 'render' as const })),
    ]) {
      if (this.stopping) return;
      try {
        const queue = this.queues.get(item.queueName);
        if (!queue) throw new Error(`Unknown queue: ${item.queueName}`);
        const job = await queue.getJob(item.queueJobId);
        let message: string | null = null;
        if (!job) message = this.missingMessage;
        else message = this.queueStateProblem(await job.getState(), item.status);
        const where = { ...this.reconciliationFilter(message), id: item.id, status: item.status, dispatch: { is: null } };
        if (item.kind === 'media') {
          await this.prisma.mediaJob.updateMany({ where, data: { errorMessage: message } });
        } else {
          await this.prisma.renderJob.updateMany({ where, data: { errorMessage: message } });
        }
      } catch (error) {
        this.logger.error(`Legacy queue check failed for ${item.queueJobId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
