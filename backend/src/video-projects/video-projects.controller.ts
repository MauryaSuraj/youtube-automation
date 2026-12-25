import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { AttachProjectScriptDto, CreateVisualStoryboardDto, CreateVideoProjectDto, UpdateVideoProjectDto } from './dto/create-video-project.dto';
import { VideoProjectsService } from './video-projects.service';
import { ProductionWorkflowService } from './production-workflow.service';
import { RecoverWorkflowDto, StartWorkflowDto } from './dto/workflow.dto';

@ApiTags('Video Projects')
@ApiCookieAuth()
@UseGuards(SessionGuard)
@Controller({ path: 'channels/:channelId/video-projects', version: '1' })
export class VideoProjectsController {
  constructor(
    private readonly projects: VideoProjectsService,
    private readonly workflows: ProductionWorkflowService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthenticatedUser, @Param('channelId', ParseUUIDPipe) channelId: string) {
    return this.projects.list(user.id, channelId);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Body() dto: CreateVideoProjectDto,
  ) {
    return this.projects.create(user.id, channelId, dto);
  }

  @Get(':projectId')
  detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.projects.detail(user.id, channelId, projectId);
  }

  @Patch(':projectId')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateVideoProjectDto,
  ) {
    return this.projects.update(user.id, channelId, projectId, dto);
  }

  @Post(':projectId/visual-storyboard')
  createVisualStoryboard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreateVisualStoryboardDto,
  ) {
    return this.projects.createVisualStoryboard(user.id, channelId, projectId, dto.storyboard);
  }

  @Post(':projectId/script')
  attachScript(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AttachProjectScriptDto,
  ) {
    return this.projects.attachScript(user.id, channelId, projectId, dto.scriptId);
  }

  @Get(':projectId/workflows/latest')
  latestWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    return this.workflows.latest(user.id, channelId, projectId);
  }

  @Post(':projectId/workflows')
  startWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: StartWorkflowDto,
  ) {
    return this.workflows.start(user.id, channelId, projectId, dto.mode);
  }

  @Post(':projectId/workflows/:workflowId/continue')
  continueWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
  ) {
    return this.workflows.resume(user.id, channelId, projectId, workflowId);
  }

  @Post(':projectId/workflows/:workflowId/cancel')
  cancelWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
  ) {
    return this.workflows.cancel(user.id, channelId, projectId, workflowId);
  }

  @Post(':projectId/workflows/:workflowId/recover-stopped')
  recoverWorkflow(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId', ParseUUIDPipe) channelId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('workflowId', ParseUUIDPipe) workflowId: string,
    @Body() dto: RecoverWorkflowDto,
  ) {
    return this.workflows.recover(user.id, channelId, projectId, workflowId, dto.confirmedStopped);
  }
}
