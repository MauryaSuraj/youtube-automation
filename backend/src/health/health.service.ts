import { Injectable } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export type HealthStatus = 'healthy' | 'unhealthy' | 'disabled';

export interface ServiceHealth {
  status: HealthStatus;
  detail?: string;
  capacityStatus?: 'available' | 'unknown';
  availableBytes?: number;
  totalBytes?: number;
  capacityDetail?: string;
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getHealth(): Promise<{
    status: 'healthy' | 'degraded';
    timestamp: string;
    services: Record<string, ServiceHealth>;
  }> {
    const [postgresql, redis, ollama, comfyui, espeak, mediaStorage] =
      await Promise.all([
        this.checkPostgresql(),
        this.checkRedis(),
        this.checkHttpService(
          'ollama',
          process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
        ),
        this.checkOptionalComfyUi(),
        this.checkEspeak(),
        this.checkMediaStorage(),
      ]);

    const services = { postgresql, redis, ollama, comfyui, espeak, mediaStorage };
    const status =
      postgresql.status === 'healthy' && redis.status === 'healthy'
        ? 'healthy'
        : 'degraded';

    return { status, timestamp: new Date().toISOString(), services };
  }

  private async checkPostgresql(): Promise<ServiceHealth> {
    try {
      return (await this.prisma.isHealthy())
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: 'PostgreSQL query failed' };
    } catch (error) {
      return { status: 'unhealthy', detail: this.errorDetail(error) };
    }
  }

  private async checkRedis(): Promise<ServiceHealth> {
    try {
      return (await this.redis.isHealthy())
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: 'Redis ping failed' };
    } catch (error) {
      return { status: 'unhealthy', detail: this.errorDetail(error) };
    }
  }

  private async checkHttpService(
    name: string,
    baseUrl: string,
  ): Promise<ServiceHealth> {
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: `${name} returned ${response.status}` };
    } catch (error) {
      return { status: 'unhealthy', detail: this.errorDetail(error) };
    }
  }

  private async checkOptionalComfyUi(): Promise<ServiceHealth> {
    if ((process.env.COMFYUI_ENABLED ?? 'false').toLowerCase() !== 'true') {
      return { status: 'disabled' };
    }

    try {
      const baseUrl =
        process.env.COMFYUI_BASE_URL ?? 'http://127.0.0.1:8188';
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/system_stats`, {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: `ComfyUI returned ${response.status}` };
    } catch (error) {
      return { status: 'unhealthy', detail: this.errorDetail(error) };
    }
  }

  private async checkEspeak(): Promise<ServiceHealth> {
    const executable = process.env.ESPEAK_EXECUTABLE_PATH ?? 'espeak-ng';
    return new Promise((resolve) => {
      const child = spawn(executable, ['--version'], { windowsHide: true });
      child.on('error', () => resolve({
        status: 'unhealthy',
        detail: `eSpeak NG executable unavailable: ${executable}`,
      }));
      child.on('exit', (code) => resolve(code === 0
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: `eSpeak NG exited with code ${code}` }));
    });
  }

  async checkMediaStorage(): Promise<ServiceHealth> {
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    try {
      await fs.mkdir(storageRoot, { recursive: true });
      const directory = await fs.mkdtemp(path.join(storageRoot, '.healthcheck-'));
      const probe = path.join(directory, 'probe');
      try {
        await fs.writeFile(probe, String(Date.now()), { flag: 'wx' });
      } finally {
        await fs.rm(probe, { force: true });
        await fs.rmdir(directory);
      }
      try {
        const stats = await fs.statfs(storageRoot, { bigint: true });
        const available = stats.bavail * stats.bsize;
        const total = stats.blocks * stats.bsize;
        if (available > BigInt(Number.MAX_SAFE_INTEGER) || total > BigInt(Number.MAX_SAFE_INTEGER)) {
          return { status: 'healthy', capacityStatus: 'unknown', capacityDetail: 'Filesystem capacity exceeds the supported range' };
        }
        return {
          status: 'healthy', capacityStatus: 'available',
          availableBytes: Number(available), totalBytes: Number(total),
        };
      } catch (error) {
        return { status: 'healthy', capacityStatus: 'unknown', capacityDetail: this.errorDetail(error) };
      }
    } catch (error) {
      return { status: 'unhealthy', detail: this.errorDetail(error) };
    }
  }

  private errorDetail(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown error';
  }
}
