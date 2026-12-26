import { IndicParlerVoiceProvider } from './indic-parler-voice-provider';
import { MediaQualityService } from './media-quality.service';
import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';
import { SessionGuard } from '../common/auth/session.guard';
import { AiModule } from '../ai/ai.module';
import { VisualPromptService } from './visual-prompt.service';
import { PiperVoiceProvider } from './piper-voice-provider';
import { VoiceRegistryService } from './voice-registry.service';
import { HealthModule } from '../health/health.module';

@Module({
  controllers: [MediaController],
  imports: [AiModule, HealthModule],
  providers: [
    MediaService,
    MediaQualityService,
    ComfyUiImageProvider,
    EspeakVoiceProvider,
    VisualPromptService,
    PiperVoiceProvider,IndicParlerVoiceProvider,
    VoiceRegistryService,
    SessionGuard,
  ],
  exports: [MediaService, ComfyUiImageProvider],
})
export class MediaModule {}
