import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { MediaModule } from '../media/media.module';
import { SessionGuard } from '../common/auth/session.guard';
import { EpisodeController } from './episode.controller';
import { StoryImportService } from './story-import.service';
import { VideoProjectsModule } from '../video-projects/video-projects.module';
import { EpisodeService } from './episode.service';
@Module({imports:[AiModule,MediaModule,VideoProjectsModule],controllers:[EpisodeController],providers:[EpisodeService,StoryImportService,SessionGuard],exports:[EpisodeService]})
export class EpisodeModule {}
