import { Module } from '@nestjs/common';
import { RenderController } from './render.controller';
import { RenderService } from './render.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [RenderController],
  providers: [RenderService, SessionGuard],
  exports: [RenderService],
})
export class RenderModule {}
