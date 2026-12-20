import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service';
import { GpuSchedulerService } from './gpu-scheduler.service';

@Global()
@Module({
  providers: [RedisService, GpuSchedulerService],
  exports: [RedisService, GpuSchedulerService],
})
export class RedisModule {}
