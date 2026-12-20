import { Global, Module } from '@nestjs/common';
import { QueueDispatchService } from './queue-dispatch.service';

@Global()
@Module({
  providers: [QueueDispatchService],
  exports: [QueueDispatchService],
})
export class QueueDispatchModule {}
