import { PublicationModule } from '../publishing/publication.module';
import { Module } from '@nestjs/common';
import { SessionGuard } from '../common/auth/session.guard';
import { VideoProjectsController } from './video-projects.controller';
import { VideoProjectsService } from './video-projects.service';
import { ProductionWorkflowService } from './production-workflow.service';
import { AiModule } from '../ai/ai.module';
import { CreativeModule } from '../creative/creative.module';
import { MediaModule } from '../media/media.module';
import { RenderModule } from '../render/render.module';

@Module({
  imports: [AiModule, CreativeModule, MediaModule, RenderModule, PublicationModule],
  controllers: [VideoProjectsController],
  providers: [VideoProjectsService, ProductionWorkflowService, SessionGuard],
  exports: [VideoProjectsService, ProductionWorkflowService],
})
export class VideoProjectsModule {}
