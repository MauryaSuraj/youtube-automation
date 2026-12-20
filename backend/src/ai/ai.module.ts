import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { OllamaTextProvider } from './ollama-text-provider';
import { SessionGuard } from '../common/auth/session.guard';
import { ModelRegistryService } from './model-registry.service';

@Module({
  controllers: [AiController],
  providers: [AiService, OllamaTextProvider, ModelRegistryService, SessionGuard],
  exports: [AiService, OllamaTextProvider, ModelRegistryService],
})
export class AiModule {}
