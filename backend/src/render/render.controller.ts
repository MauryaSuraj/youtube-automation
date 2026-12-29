import { Body, Controller, Get, Param, Post, Res, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { RenderService } from './render.service';
import { CreateRenderProjectDto } from './dto/create-render-project.dto';

@ApiTags('Video Rendering')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class RenderController {
  constructor(private readonly render: RenderService) {}

  @Get('channels/:channelId/render-settings')
  settings(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string){return this.render.editingSettings(user.id,channelId);}
  @Get('channels/:channelId/render-settings/music-preview/:mood')
  async musicPreview(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string,@Param('mood') mood:string,@Res() response:Response){
    const audio=await this.render.previewMusic(user.id,channelId,mood);
    response.setHeader('Cache-Control','no-store');response.type('audio/wav').send(audio);
  }
  @Get('channels/:channelId/render-settings/sound-preview/:effect')
  async soundPreview(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string,@Param('effect') effect:string,@Res() response:Response){
    const audio=await this.render.previewSound(user.id,channelId,effect);response.setHeader('Cache-Control','no-store');response.type('audio/wav').send(audio);
  }
  @Post('channels/:channelId/render-settings')
  saveSettings(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string,@Body() body:unknown){return this.render.saveEditing(user.id,channelId,body);}

  @Get('channels/:channelId/render-projects')
  projects(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
  ) {
    return this.render.projects(user.id, channelId);
  }

  @Post('channels/:channelId/render-projects')
  createProject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: CreateRenderProjectDto,
  ) {
    return this.render.createProject(
      user.id,
      channelId,
      dto.scriptId,
      dto.format ?? 'landscape',
    );
  }

  @Post('channels/:channelId/render-projects/:projectId/render')
  enqueue(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.render.enqueueRender(user.id, channelId, projectId);
  }

  @Post('channels/:channelId/render-projects/:projectId/jobs/:jobId/cancel')
  cancelJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('projectId') projectId: string,
    @Param('jobId') jobId: string,
  ) {
    return this.render.cancelJob(user.id, channelId, projectId, jobId);
  }

  @Post('channels/:channelId/render-projects/:projectId/jobs/:jobId/recover-stopped')
  recoverStoppedJob(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('projectId') projectId: string,
    @Param('jobId') jobId: string,
    @Body() body: { confirmedStopped?: boolean },
  ) {
    return this.render.recoverStoppedJob(user.id, channelId, projectId, jobId, body?.confirmedStopped);
  }

  @Get('channels/:channelId/render-projects/:projectId')
  getProject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.render.getProject(user.id, channelId, projectId);
  }

  @Get('channels/:channelId/render-projects/:projectId/outputs/:outputType')
  async getOutput(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('projectId') projectId: string,
    @Param('outputType') outputType: 'MP4' | 'PREVIEW' | 'THUMBNAIL' | 'SUBTITLE',
    @Res() response: Response,
  ) {
    const file = await this.render.getOutputFile(
      user.id,
      channelId,
      projectId,
      outputType,
    );
    response.type(file.mimeType);
    response.sendFile(file.absolutePath);
  }
}
