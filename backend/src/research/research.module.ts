import { Module } from '@nestjs/common';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { AiModule } from '../ai/ai.module';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [ResearchController],
  imports: [AiModule],
  providers: [ResearchService, SessionGuard],
})
export class ResearchModule {}
