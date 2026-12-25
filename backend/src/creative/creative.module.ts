import { CharacterStudioService } from './character-studio.service';
import { AiModule } from '../ai/ai.module';
import { MediaModule } from '../media/media.module';
import { Module } from '@nestjs/common';
import { CreativeController } from './creative.controller';
import { CreativeService } from './creative.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  imports:[AiModule,MediaModule],
  controllers: [CreativeController],
  providers: [CreativeService, CharacterStudioService, SessionGuard],
  exports: [CreativeService],
})
export class CreativeModule {}
