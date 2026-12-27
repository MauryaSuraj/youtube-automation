import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { ResearchService } from './research.service';
import { CreateCompetitorDto } from './dto/competitor.dto';
import { CreateResearchDto } from './dto/research.dto';
import { UpdateIdeaDto } from './dto/idea.dto';
import { CreateCalendarDto } from './dto/calendar.dto';

@ApiTags('Research')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class ResearchController {
  constructor(private readonly research: ResearchService) {}

  @Get('channels/:channelId/competitors')
  competitors(@CurrentUser() user: AuthenticatedUser, @Param('channelId') channelId: string) {
    return this.research.competitors(user.id, channelId);
  }

  @Post('channels/:channelId/competitors')
  createCompetitor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCompetitorDto,
  ) {
    return this.research.createCompetitor(user.id, channelId, dto);
  }

  @Delete('channels/:channelId/competitors/:competitorId')
  deleteCompetitor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('competitorId') competitorId: string,
  ) {
    return this.research.deleteCompetitor(user.id, channelId, competitorId);
  }

  @Post('channels/:channelId/research')
  createResearch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: CreateResearchDto,
  ) {
    return this.research.createResearch(user.id, channelId, dto);
  }

  @Post('channels/:channelId/research/:runId/continue')
  continueResearch(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('runId') runId: string,
  ) {
    return this.research.continueResearch(user.id, channelId, runId);
  }

  @Get('channels/:channelId/research')
  researchRuns(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
  ) {
    return this.research.runs(user.id, channelId);
  }

  @Get('channels/:channelId/ideas')
  ideas(@CurrentUser() user: AuthenticatedUser, @Param('channelId') channelId: string) {
    return this.research.ideas(user.id, channelId);
  }

  @Patch('ideas/:ideaId')
  updateIdea(
    @CurrentUser() user: AuthenticatedUser,
    @Param('ideaId') ideaId: string,
    @Body() dto: UpdateIdeaDto,
  ) {
    return this.research.updateIdea(user.id, ideaId, dto);
  }

  @Get('channels/:channelId/calendar')
  calendar(@CurrentUser() user: AuthenticatedUser, @Param('channelId') channelId: string) {
    return this.research.calendar(user.id, channelId);
  }

  @Post('channels/:channelId/calendar')
  createCalendar(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCalendarDto,
  ) {
    return this.research.createCalendar(user.id, channelId, dto);
  }
}
