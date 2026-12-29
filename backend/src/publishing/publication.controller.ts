import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { SessionGuard } from '../common/auth/session.guard';
import { YoutubeService } from './youtube.service';
import { PublicationService } from './publication.service';
import { PrismaService } from '../prisma/prisma.service';
import { ConflictException } from '@nestjs/common';

@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class PublicationController {
  constructor(private readonly youtube: YoutubeService, private readonly publications: PublicationService, private readonly prisma: PrismaService) {}
  @Get('channels/:channelId/youtube')
  connection(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string) {
    return this.youtube.connection(user.id, channelId);
  }
  @Post('channels/:channelId/youtube/connect')
  connect(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string) {
    return this.youtube.start(user.id, channelId);
  }
  @Get('youtube/oauth/callback')
  async callback(@CurrentUser() user: AuthenticatedUser, @Query('state') state: string, @Query('code') code: string, @Res() res: Response) {
    const { channelId } = await this.youtube.finish(user.id, state, code);
    res.redirect('http://localhost:4200/channels/'+encodeURIComponent(channelId)+'/publishing?connected=true');
  }
  @Post('channels/:channelId/youtube/disconnect')
  disconnect(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string) {
    return this.youtube.disconnect(user.id, channelId);
  }
  @Get('channels/:channelId/publications')
  publicationsList(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string) {
    return this.publications.list(user.id, channelId);
  }
  @Get('channels/:channelId/video-projects/:projectId/publication')
  get(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.publications.get(user.id, channelId, projectId);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/prepare')
  async prepare(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    const run = await this.prisma.productionWorkflow.findFirst({ where: { projectId, status: 'COMPLETED', project: { ownerId: user.id, channelId } },
      orderBy: { createdAt: 'desc' }, include: { stages: { where: { name: 'FINAL_RENDER' } } } });
    const stage = run?.stages[0];
    const input = stage?.input as { scriptVersion?: number } | undefined;
    const output = stage?.output as { renderProjectId?: string } | undefined;
    if (!input?.scriptVersion || !output?.renderProjectId) throw new ConflictException('Complete a current final workflow render first');
    return this.publications.prepare(user.id, channelId, projectId, output.renderProjectId, input.scriptVersion);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/metadata')
  edit(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() body: unknown) {
    return this.publications.edit(user.id, channelId, projectId, body);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/thumbnail/preview')
  previewThumbnail(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()body:unknown){return this.publications.previewThumbnail(user.id,c,p,body);}
  @Post('channels/:channelId/video-projects/:projectId/publication/thumbnail/approve')
  approveThumbnail(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()body:unknown){return this.publications.approveThumbnail(user.id,c,p,body);}
  @Post('channels/:channelId/video-projects/:projectId/publication/thumbnail/reset')
  resetThumbnail(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.publications.resetThumbnail(user.id,c,p);}
  @Get('channels/:channelId/video-projects/:projectId/publication/thumbnail')
  async thumbnail(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Res()res:Response){
    const bytes=await this.publications.getThumbnail(user.id,c,p);res.setHeader('Cache-Control','no-store');res.type('image/jpeg').send(bytes);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/approve-packaging')
  approvePackaging(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.publications.approvePackaging(user.id,c,p);}
  @Post('channels/:channelId/video-projects/:projectId/publication/queue')
  queue(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() body: unknown) {
    return this.publications.queue(user.id, channelId, projectId, body);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/resume')
  resume(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() body: { confirmedStopped?: boolean }) {
    return this.publications.resume(user.id, channelId, projectId, body.confirmedStopped === true);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/cancel')
  cancel(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.publications.cancel(user.id, channelId, projectId);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/reconcile')
  reconcile(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() body: { videoId: string }) {
    return this.publications.reconcile(user.id, channelId, projectId, body.videoId);
  }
  @Post('channels/:channelId/video-projects/:projectId/publication/audience')
  audience(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.publications.audience(user.id,c,p)}
  @Post('channels/:channelId/video-projects/:projectId/publication/audience/manual')
  manualAudience(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.publications.manualAudience(user.id,c,p,b)}
  @Post('channels/:channelId/video-projects/:projectId/publication/sync')
  sync(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string, @Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.publications.sync(user.id, channelId, projectId);
  }
}
