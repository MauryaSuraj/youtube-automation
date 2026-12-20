import { Module } from '@nestjs/common';
import { CreativeController } from './creative.controller';
import { CreativeService } from './creative.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [CreativeController],
  providers: [CreativeService, SessionGuard],
  exports: [CreativeService],
})
export class CreativeModule {}
