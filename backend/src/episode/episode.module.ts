import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { MediaModule } from '../media/media.module';
import { SessionGuard } from '../common/auth/session.guard';
import { EpisodeController } from './episode.controller';
import { EpisodeService } from './episode.service';
@Module({imports:[AiModule,MediaModule],controllers:[EpisodeController],providers:[EpisodeService,SessionGuard],exports:[EpisodeService]})
export class EpisodeModule {}
