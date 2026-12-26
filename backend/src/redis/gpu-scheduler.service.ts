import { BadRequestException, ConflictException, Injectable, Logger, OnApplicationBootstrap, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.service';
import { PrismaService } from '../prisma/prisma.service';

export class GpuExecutionFinishedError extends ServiceUnavailableException {}
export class GpuExecutionUncertainError extends ServiceUnavailableException {}

export const STOPPED_GPU_CONFIRMATION = 'I verified the original worker, provider, and related GPU work stopped';

interface GpuWorkContext {
  recordProviderJob(jobId: string): Promise<void>;
}

@Injectable()
export class GpuSchedulerService implements OnApplicationBootstrap {
  private readonly key = 'ai-creator:gpu:inference';
  private readonly leaseMs = 45_000;
  private readonly waitTimeoutMs: number;
  private readonly logger = new Logger(GpuSchedulerService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {
    const configured = process.env.GPU_WAIT_TIMEOUT_MS;
    const timeout = configured === undefined || configured.trim() === '' ? 120_000 : Number(configured);
    if (!Number.isInteger(timeout) || timeout < 0 || timeout > 3_600_000) {
      throw new Error('GPU_WAIT_TIMEOUT_MS must be an integer between 0 and 3600000');
    }
    this.waitTimeoutMs = timeout;
  }

  async onApplicationBootstrap(): Promise<void> {
    try {
      const state = await this.status();
      if (state.state !== 'idle') {
        this.logger.warn(`GPU startup reconciliation: ${state.detail}`);
      }
    } catch (error) {
      this.logger.error(`GPU startup reconciliation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async runExclusive<T>(
    work: (context: GpuWorkContext) => Promise<T>,
    provider?: 'ollama' | 'comfyui',
    providerEndpoint?: string,
  ): Promise<T> {
    const token = randomUUID();
    const deadline = Date.now() + this.waitTimeoutMs;
    const endpoint = providerEndpoint ? this.endpointIdentity(providerEndpoint) : undefined;
    while (!(await this.acquire(token, provider, endpoint))) {
      if (Date.now() >= deadline) {
        throw await this.busyError();
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(1000, Math.max(0, deadline - Date.now()))));
      if (Date.now() >= deadline) {
        throw await this.busyError();
      }
    }

    let active = true;
    const heartbeat = setInterval(() => {
      void this.renew(token)
        .catch((error: unknown) => {
          if (active) this.logger.error(`GPU heartbeat failed: ${error instanceof Error ? error.message : String(error)}`);
        });
    }, 15_000);
    heartbeat.unref();
    let result: T;
    let providerJobId: string | undefined;
    try {
      result = await work({
        recordProviderJob: async (jobId) => {
          if (!jobId.trim()) throw new Error('Provider job ID is empty');
          await this.updateReservation(token, { providerJobId: jobId, heartbeatAt: new Date() });
          providerJobId = jobId;
        },
      });
    } catch (error) {
      if (error instanceof GpuExecutionFinishedError) {
        await this.release(token);
        throw error;
      }
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`GPU reservation retained: provider=${provider ?? 'unknown'}, job=${providerJobId ?? 'unknown'}, reason=${reason.slice(0, 2000)}`);
      throw new GpuExecutionUncertainError(`Inference failed; GPU lock retained until verified safe to clear: ${reason}`);
    } finally {
      active = false;
      clearInterval(heartbeat);
    }
    await this.release(token);
    return result;
  }

  private async busyError(): Promise<ServiceUnavailableException> {
    const prefix = 'GPU is busy: scheduler wait limit reached';
    try {
      const state = await this.status();
      const owner = [state.provider, state.providerJobId && `job ${state.providerJobId}`].filter(Boolean).join(' · ');
      const heartbeat = state.heartbeatAt ? `; last heartbeat ${state.heartbeatAt.toISOString()}` : '';
      const guidance = state.state === 'reserved'
        ? 'Wait for the active reservation to finish; do not clear it.'
        : 'Check AI Models → GPU reservation before attempting recovery.';
      return new ServiceUnavailableException(`${prefix}; reservation ${state.state}${owner ? ` (${owner})` : ''}${heartbeat}. ${state.detail}. ${guidance}`);
    } catch {
      return new ServiceUnavailableException(`${prefix}; reservation status unavailable. Check AI Models → GPU reservation before attempting recovery.`);
    }
  }

  async status(): Promise<{
    state: 'idle' | 'reserved' | 'uncertain' | 'unavailable';
    provider: string | null;
    providerJobId: string | null;
    createdAt: Date | null;
    heartbeatAt: Date | null;
    detail: string;
  }> {
    const reservation = await this.prisma.gpuReservation.findUnique({ where: { resource: this.key } });
    const info = {
      provider: reservation?.provider ?? null,
      providerJobId: reservation?.providerJobId ?? null,
      createdAt: reservation?.createdAt ?? null,
      heartbeatAt: reservation?.heartbeatAt ?? null,
    };
    if (this.redis.client.status !== 'ready') {
      return { ...info, state: 'unavailable', detail: 'Redis lock status is unavailable; do not assume the GPU is idle' };
    }
    let timer: NodeJS.Timeout | undefined;
    let redisOwner: string | null;
    try {
      redisOwner = await Promise.race([
        this.redis.client.get(this.key),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Redis lock check timed out')), 3_000);
          timer.unref();
        }),
      ]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ...info, state: 'unavailable', detail: `Redis lock check failed: ${reason}` };
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (reservation && redisOwner === reservation.ownerToken) {
      const heartbeat = reservation.heartbeatAt ?? reservation.createdAt;
      if (Date.now() - heartbeat.getTime() >= 60_000) {
        return { ...info, state: 'uncertain', detail: 'GPU worker heartbeat is stale; provider execution may still be active' };
      }
      return { ...info, state: 'reserved', detail: 'Reservation exists; provider execution state is not confirmed' };
    }
    if (reservation || redisOwner) {
      return { ...info, state: 'uncertain', detail: 'GPU lock and reservation differ; investigate before recovery' };
    }
    return { ...info, state: 'idle', detail: 'No app reservation observed; external workloads are not tracked' };
  }

  async recoverComfyUi(
    operatorId: string,
    providerEndpoint: string,
    verifyFinished: (promptId: string) => Promise<void>,
  ): Promise<{ state: 'released'; providerJobId: string }> {
    const reservation = await this.prisma.gpuReservation.findUnique({ where: { resource: this.key } });
    if (!reservation) throw new ConflictException('No tracked GPU reservation is available for recovery');
    if (reservation.provider !== 'comfyui' || !reservation.providerJobId) {
      throw new ConflictException('Only a tracked ComfyUI prompt can be checked for recovery; investigate this reservation manually');
    }
    if (!reservation.providerEndpoint || reservation.providerEndpoint !== this.endpointIdentity(providerEndpoint)) {
      throw new ConflictException('The original ComfyUI endpoint cannot be verified; investigate this reservation manually');
    }
    if (!reservation.heartbeatAt || Date.now() - reservation.heartbeatAt.getTime() < 60_000) {
      throw new ConflictException('The GPU worker may still be active; wait and verify the provider before recovery');
    }
    if (this.redis.client.status !== 'ready') {
      throw new ServiceUnavailableException('Redis is unavailable; the GPU reservation was not changed');
    }
    await verifyFinished(reservation.providerJobId);

    const recoveryToken = randomUUID();
    const locked = await this.redis.client.eval(
      'local owner = redis.call("get", KEYS[1]); if owner and owner ~= ARGV[1] then return 0 end; redis.call("set", KEYS[1], ARGV[2], "PX", 60000); return 1',
      1, this.key, reservation.ownerToken, recoveryToken,
    );
    if (locked !== 1) throw new ConflictException('GPU lock ownership changed; the reservation was not recovered');
    try {
      const deleted = await this.prisma.gpuReservation.deleteMany({
        where: {
          resource: this.key,
          ownerToken: reservation.ownerToken,
          provider: 'comfyui',
          providerEndpoint: reservation.providerEndpoint,
          providerJobId: reservation.providerJobId,
          heartbeatAt: reservation.heartbeatAt,
        },
      });
      if (deleted.count !== 1) throw new ConflictException('GPU reservation changed during recovery; inspect it again');
    } finally {
      await this.releaseRedis(recoveryToken);
    }
    this.logger.warn(`Operator ${operatorId} recovered completed ComfyUI prompt ${reservation.providerJobId}`);
    return { state: 'released', providerJobId: reservation.providerJobId };
  }

  async recoverStopped(
    operatorId: string, confirmation: unknown, verifyIdle: () => Promise<void>,
  ): Promise<{ state: 'released' }> {
    if (confirmation !== STOPPED_GPU_CONFIRMATION) {
      throw new BadRequestException('Explicit confirmation that the original worker and provider stopped is required');
    }
    const reservation = await this.prisma.gpuReservation.findUnique({ where: { resource: this.key } });
    if (this.redis.client.status !== 'ready') {
      throw new ServiceUnavailableException('Redis is unavailable; the GPU reservation was not changed');
    }
    if (!reservation) return this.recoverLegacyStopped(operatorId, verifyIdle);
    const lastHeartbeat = reservation.heartbeatAt ?? reservation.createdAt;
    if (Date.now() - lastHeartbeat.getTime() < 300_000) {
      throw new ConflictException('The GPU worker may still be active; wait at least five minutes and verify it stopped');
    }
    await verifyIdle();
    const recoveryToken = randomUUID();
    const locked = await this.redis.client.eval(
      'local owner = redis.call("get", KEYS[1]); if owner and owner ~= ARGV[1] then return 0 end; redis.call("set", KEYS[1], ARGV[2], "PX", 60000); return 1',
      1, this.key, reservation.ownerToken, recoveryToken,
    );
    if (locked !== 1) throw new ConflictException('GPU lock ownership changed; the reservation was not recovered');
    try {
      await this.prisma.$transaction(async (transaction) => {
        const deleted = await transaction.gpuReservation.deleteMany({
          where: {
            resource: this.key,
            ownerToken: reservation.ownerToken,
            provider: reservation.provider,
            providerEndpoint: reservation.providerEndpoint,
            providerJobId: reservation.providerJobId,
            heartbeatAt: reservation.heartbeatAt,
            createdAt: reservation.createdAt,
          },
        });
        if (deleted.count !== 1) throw new ConflictException('GPU reservation changed during recovery; inspect it again');
        await transaction.auditLog.create({
          data: {
            userId: operatorId,
            action: 'GPU_RESERVATION_RECOVERED_AFTER_STOP',
            entityType: 'GPU_RESERVATION',
            entityId: this.key,
            metadata: { provider: reservation.provider, providerJobId: reservation.providerJobId },
          },
        });
      });
    } finally {
      await this.releaseRedis(recoveryToken);
    }
    this.logger.warn(`Operator ${operatorId} recovered a GPU reservation after confirming the original processes stopped`);
    return { state: 'released' };
  }

  private async recoverLegacyStopped(operatorId: string, verifyIdle: () => Promise<void>): Promise<{ state: 'released' }> {
    const ownerToken = await this.redis.client.get(this.key);
    if (ownerToken === null) throw new ConflictException('No GPU lock or reservation is available for recovery');
    await verifyIdle();
    const heartbeatAt = new Date();
    const marker = {
      resource: this.key, ownerToken, provider: 'legacy-recovery',
      providerEndpoint: null, providerJobId: null, heartbeatAt,
    };
    const inserted = await this.prisma.gpuReservation.createMany({ data: [marker], skipDuplicates: true });
    if (inserted.count !== 1) throw new ConflictException('GPU reservation changed during recovery; inspect it again');

    const recoveryToken = randomUUID();
    let locked = false;
    let ownershipChanged = false;
    try {
      const result = await this.redis.client.eval(
        'if redis.call("get", KEYS[1]) ~= ARGV[1] then return 0 end; redis.call("set", KEYS[1], ARGV[2], "PX", 60000); return 1',
        1, this.key, ownerToken, recoveryToken,
      );
      if (result !== 1) {
        ownershipChanged = true;
        throw new ConflictException('GPU lock ownership changed; the reservation was not recovered');
      }
      locked = true;
      await this.prisma.$transaction(async (transaction) => {
        const deleted = await transaction.gpuReservation.deleteMany({ where: marker });
        if (deleted.count !== 1) throw new ConflictException('GPU reservation changed during recovery; inspect it again');
        await transaction.auditLog.create({
          data: {
            userId: operatorId,
            action: 'GPU_RESERVATION_RECOVERED_AFTER_STOP',
            entityType: 'GPU_RESERVATION',
            entityId: this.key,
            metadata: { provider: 'legacy-redis-only', providerJobId: null },
          },
        });
      });
    } finally {
      if (locked) await this.releaseRedis(recoveryToken);
      else if (ownershipChanged) await this.prisma.gpuReservation.deleteMany({ where: marker });
    }
    this.logger.warn(`Operator ${operatorId} recovered a legacy GPU lock after confirming the original processes stopped`);
    return { state: 'released' };
  }

  private endpointIdentity(value: string): string {
    const endpoint = new URL(value);
    return `${endpoint.origin}${endpoint.pathname.replace(/\/$/, '')}`;
  }

  private async updateReservation(token: string, data: { heartbeatAt: Date; providerJobId?: string }): Promise<void> {
    const updated = await this.prisma.gpuReservation.updateMany({
      where: { resource: this.key, ownerToken: token },
      data,
    });
    if (updated.count !== 1) throw new Error('GPU reservation ownership was lost');
  }

  private async renew(token: string): Promise<void> {
    const renewed = await this.redis.client.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("pexpire", KEYS[1], ARGV[2]) else return 0 end',
      1, this.key, token, this.leaseMs,
    );
    if (renewed !== 1) throw new Error('GPU lease ownership was lost');
    await this.updateReservation(token, { heartbeatAt: new Date() });
  }

  private async acquire(token: string, provider?: 'ollama' | 'comfyui', providerEndpoint?: string): Promise<boolean> {
    if (await this.redis.client.set(this.key, token, 'PX', this.leaseMs, 'NX') !== 'OK') return false;
    try {
      const reservation = await this.prisma.gpuReservation.createMany({
        data: [{
          resource: this.key, ownerToken: token, provider: provider ?? null,
          providerEndpoint: providerEndpoint ?? null, heartbeatAt: new Date(),
        }],
        skipDuplicates: true,
      });
      if (reservation.count === 1) return true;
    } catch (error) {
      await this.releaseRedis(token);
      throw error;
    }
    await this.releaseRedis(token);
    return false;
  }

  private async release(token: string): Promise<void> {
    await this.releaseRedis(token);
    const reservation = await this.prisma.gpuReservation.deleteMany({
      where: { resource: this.key, ownerToken: token },
    });
    if (reservation.count !== 1) {
      throw new ServiceUnavailableException('GPU reservation could not be released; check the scheduler');
    }
  }

  private async releaseRedis(token: string): Promise<void> {
    const released = await this.redis.client.eval(
      'local owner = redis.call("get", KEYS[1]); if not owner then return 2 end; if owner == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      1, this.key, token,
    );
    if (released !== 1 && released !== 2) {
      throw new ServiceUnavailableException('GPU lock could not be released; check the scheduler');
    }
  }
}
