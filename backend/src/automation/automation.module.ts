import { EpisodeModule } from '../episode/episode.module';
import { Module } from '@nestjs/common';
import { SessionGuard } from '../common/auth/session.guard';
import { ResearchModule } from '../research/research.module';
import { VideoProjectsModule } from '../video-projects/video-projects.module';
import { PublicationModule } from '../publishing/publication.module';
import { AutomationController } from './automation.controller';
import { AutomationService } from './automation.service';
@Module({imports:[ResearchModule,VideoProjectsModule,PublicationModule,EpisodeModule],controllers:[AutomationController],providers:[AutomationService,SessionGuard]})
export class AutomationModule {}
