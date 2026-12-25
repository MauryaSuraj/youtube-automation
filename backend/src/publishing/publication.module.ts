import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { SessionGuard } from '../common/auth/session.guard';
import { PublicationController } from './publication.controller';
import { PublicationService } from './publication.service';
import { YoutubeService } from './youtube.service';
@Module({ imports: [AiModule], controllers: [PublicationController], providers: [PublicationService, YoutubeService, SessionGuard], exports: [PublicationService, YoutubeService] })
export class PublicationModule {}
