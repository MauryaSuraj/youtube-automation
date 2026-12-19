import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { EspeakVoiceProvider } from './espeak-voice-provider';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    ComfyUiImageProvider,
    EspeakVoiceProvider,
    SessionGuard,
  ],
  exports: [MediaService],
})
export class MediaModule {}
