import { Module } from '@nestjs/common';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { OllamaTextProvider } from '../ai/ollama-text-provider';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [ResearchController],
  providers: [ResearchService, OllamaTextProvider, SessionGuard],
})
export class ResearchModule {}
