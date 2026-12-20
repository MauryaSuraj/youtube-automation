import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.service';

@Injectable()
export class GpuSchedulerService {
  private readonly key = 'ai-creator:gpu:inference';

  constructor(private readonly redis: RedisService) {}

  async runExclusive<T>(work: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const deadline = Date.now() + 120_000;
    while (await this.redis.client.set(this.key, token, 'NX') !== 'OK') {
      if (Date.now() >= deadline) {
        throw new ServiceUnavailableException('GPU is busy or locked after a failed inference; check running jobs before clearing the scheduler lock');
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    let result: T;
    try {
      result = await work();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ServiceUnavailableException(`Inference failed; GPU lock retained until verified safe to clear: ${reason}`);
    }
    const released = await this.redis.client.eval(
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      1, this.key, token,
    );
    if (released !== 1) throw new ServiceUnavailableException('GPU lock could not be released; check the scheduler');
    return result;
  }
}
