import {
  Controller,
  Body,
  Get,
  Header,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { MediaService } from './media.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { VoiceRegistryService } from './voice-registry.service';
import { GenerateImageDto } from './dto/generate-image.dto';

@ApiTags('Media Generation')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly comfyui: ComfyUiImageProvider,
    private readonly voices: VoiceRegistryService,
  ) {}

  @Get('media/providers/health')
  async providersHealth() {
    return {
      image: await this.comfyui.healthCheck(),
      voice: await this.voices.health('hi-IN'),
    };
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/:sceneId/generate-image')
  generateImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
    @Param('sceneId') sceneId: string,
    @Body() dto: GenerateImageDto,
  ) {
    return this.media.requestSceneImage(
      user.id,
      channelId,
      scriptId,
      sceneId,
      dto.seed,
    );
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/:sceneId/generate-voice')
  generateVoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
    @Param('sceneId') sceneId: string,
  ) {
    return this.media.requestSceneVoice(
      user.id,
      channelId,
      scriptId,
      sceneId,
    );
  }

  @Get('channels/:channelId/media/jobs')
  jobs(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Query('sceneId') sceneId?: string,
  ) {
    return this.media.jobs(user.id, channelId, sceneId);
  }

  @Get('channels/:channelId/media/assets')
  assets(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Query('sceneId') sceneId?: string,
  ) {
    return this.media.assets(user.id, channelId, sceneId);
  }

  @Post('channels/:channelId/media/assets/:assetId/approve')
  approveAsset(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('assetId') assetId: string,
  ) {
    return this.media.approveAsset(user.id, channelId, assetId);
  }

  @Get('channels/:channelId/media/assets/:assetId/file')
  @Header('Cache-Control', 'private, max-age=3600')
  async getAssetFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('assetId') assetId: string,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.media.getAssetFile(user.id, channelId, assetId);
    response.type(file.mimeType);
    response.sendFile(file.absolutePath);
  }
}
