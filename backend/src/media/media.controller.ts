import { BadRequestException, ConflictException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { VoiceModelSchema } from '../episode/speech';
import { resolveStorageFile } from '../common/storage-path';
import {
  Controller,
  Body,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_SCENE_VIDEO_BYTES } from './scene-video';
import { Response } from 'express';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { cpuAnimationEnabled } from './cpu-animation';
import { MediaService } from './media.service';
import { ComfyUiImageProvider } from './comfyui-image-provider';
import { VoiceRegistryService } from './voice-registry.service';
import { GenerateImageDto } from './dto/generate-image.dto';
import { GenerateVideoDto } from './dto/generate-video.dto';
import { GpuSchedulerService } from '../redis/gpu-scheduler.service';
import { HealthService } from '../health/health.service';
import { OllamaTextProvider } from '../ai/ollama-text-provider';
import { cutoutHealth } from '../episode/cutout-preparation';

@ApiTags('Media Generation')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly comfyui: ComfyUiImageProvider,
    private readonly voices: VoiceRegistryService,
    private readonly gpu: GpuSchedulerService,
    private readonly health: HealthService,
    private readonly ollama: OllamaTextProvider,
  ) {}

  @Get('media/providers/health')
  async providersHealth() {
    const [image, voice, storage] = await Promise.all([
      this.comfyui.healthCheck(),
      this.voices.health('hi-IN'),
      this.health.checkMediaStorage(),
    ]);
    return {
      image,
      imageConfiguration: await this.comfyui.configurationCheck(image),
      layered2dConfiguration:await this.comfyui.configurationCheck(image,false,undefined,false,false,true,'front'),
      layered2dVariantConfiguration:await this.comfyui.configurationCheck(image,true,undefined,false,true,true,'front'),
      layered2dBackgroundConfiguration:await this.comfyui.configurationCheck(image,false,undefined,false,false,true),
      cutout:await cutoutHealth(),
      episodeReferenceConfiguration: await this.comfyui.configurationCheck(image,true),
      characterViewConfiguration: await this.comfyui.configurationCheck(image,true,'profile'),
      characterPoseConfiguration: await this.comfyui.configurationCheck(image,true,'back'),
      characterFrontConfiguration: await this.comfyui.configurationCheck(image,true,'front'),
      cinematicReferenceConfiguration: await this.comfyui.configurationCheck(image,true,undefined,false,true),
      videoConfiguration: cpuAnimationEnabled()?{state:'checks_passed',detail:'Selected original CPU vector animation template (no diffusion checkpoint); uses local SVG rasterization and FFmpeg.'}:await this.comfyui.videoConfigurationCheck(),
      voice,
      storage,
    };
  }

  private voicePreviewInProgress=false;
  @Post('media/providers/voice-preview')
  async voicePreview(@Body() body:unknown,@Res() res:Response){
    const voice=VoiceModelSchema.safeParse((body as {voice?:unknown})?.voice);
    if(!voice.success)throw new BadRequestException('Select an installed Hindi voice');
    if(this.voicePreviewInProgress)throw new ConflictException('Another voice preview is recording; please wait');
    this.voicePreviewInProgress=true;
    let filename:string|undefined;
    try{
      const provider=await this.voices.select('hi-IN');
      if(provider.name!=='piper')throw new BadRequestException('Enable the local Piper neural voice to hear a neural sample');
      await this.voices.requireSpeakers(provider.name,[voice.data]);
      const result=await provider.generate({text:'रात के बारह बज रहे थे। स्टेशन पर अचानक एक आवाज़ सुनाई दी।',language:'hi-IN',speaker:voice.data});
      filename=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),result.relativePath);
      res.type('audio/wav').send(await fs.readFile(filename));
    }finally{this.voicePreviewInProgress=false;if(filename)await fs.rm(filename,{force:true})}
  }

  @Get('channels/:channelId/production-studio')
  studioDefaults(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) channelId:string){return this.media.studioDefaults(user.id,channelId)}
  @Post('channels/:channelId/production-studio')
  saveStudio(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) channelId:string,@Body() body:unknown){return this.media.saveStudioDefaults(user.id,channelId,body)}
  @Post('channels/:channelId/production-studio/voice-preview')
  async studioPreview(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) channelId:string,@Body() body:unknown,@Res() res:Response){const bytes=await this.media.previewStudioVoice(user.id,channelId,body);res.setHeader('Cache-Control','private, no-store');res.type('audio/wav').send(bytes)}

  @Get('media/providers/gpu')
  gpuStatus() {
    return this.gpu.status();
  }

  @Post('media/providers/gpu/recover')
  recoverGpu(@CurrentUser() user: AuthenticatedUser) {
    return this.comfyui.recoverGpuReservation(user.id);
  }

  @Post('media/providers/gpu/recover-stopped')
  recoverStoppedGpu(@CurrentUser() user: AuthenticatedUser, @Body() body: { confirmation?: string }) {
    return this.gpu.recoverStopped(user.id, body?.confirmation, async () => {
      await this.comfyui.verifyEmptyQueue();
      await this.ollama.verifyNoLoadedModels();
    });
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/:sceneId/generate-video')
  generateVideo(@CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string, @Param('scriptId', ParseUUIDPipe) scriptId: string,
    @Param('sceneId', ParseUUIDPipe) sceneId: string, @Body() dto: GenerateVideoDto) {
    return this.media.requestSceneVideo(user.id, channelId, scriptId, sceneId, undefined, dto?.videoPreset);
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/:sceneId/import-image')
  @UseInterceptors(FileInterceptor('file',{limits:{fileSize:10*1024*1024,files:1,fields:0,parts:2}}))
  importImage(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) channelId:string,
    @Param('scriptId',ParseUUIDPipe) scriptId:string,@Param('sceneId',ParseUUIDPipe) sceneId:string,@UploadedFile() file?:{buffer:Buffer}){
    return this.media.importSceneImage(user.id,channelId,scriptId,sceneId,file?.buffer);
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/:sceneId/import-video')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_SCENE_VIDEO_BYTES, files: 1, fields: 0, parts: 2 } }))
  importVideo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('scriptId', ParseUUIDPipe) scriptId: string,
    @Param('sceneId', ParseUUIDPipe) sceneId: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    return this.media.importSceneVideo(user.id, channelId, scriptId, sceneId, file?.buffer);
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
    @Query('scriptId', new ParseUUIDPipe({ optional: true })) scriptId?: string,
  ) {
    return this.media.jobs(user.id, channelId, sceneId, scriptId);
  }

  @Post('channels/:channelId/media/jobs/:jobId/cancel')
  cancelJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.media.cancelJob(user.id, channelId, jobId);
  }

  @Post('channels/:channelId/media/jobs/:jobId/recover-stopped')
  recoverStoppedJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('jobId') jobId: string,
    @Body() body: { confirmedStopped?: boolean },
  ) {
    return this.media.recoverStoppedJob(user.id, channelId, jobId, body?.confirmedStopped);
  }

  @Get('channels/:channelId/media/assets')
  assets(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Query('sceneId') sceneId?: string,
    @Query('scriptId', new ParseUUIDPipe({ optional: true })) scriptId?: string,
  ) {
    return this.media.assets(user.id, channelId, sceneId, scriptId);
  }

  @Post('channels/:channelId/media/assets/:assetId/approve')
  approveAsset(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('assetId') assetId: string,
  ) {
    return this.media.approveAsset(user.id, channelId, assetId);
  }

  @Post('channels/:channelId/media/assets/:assetId/reject')
  rejectAsset(@CurrentUser() user: AuthenticatedUser,@Param('channelId') channelId:string,@Param('assetId') assetId:string){
    return this.media.approveAsset(user.id,channelId,assetId,false);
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
