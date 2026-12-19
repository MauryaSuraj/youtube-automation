import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { AiService } from './ai.service';
import { GenerateScriptDto } from './dto/generate-script.dto';

@ApiTags('Local AI')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class AiController {
  constructor(private readonly aiService: AiService) {}

  @Get('ai/providers')
  discoverModels(@CurrentUser() user: AuthenticatedUser) {
    return this.aiService.discoverModels(user.id);
  }

  @Get('ai/models')
  getModels() {
    return this.aiService.getModels();
  }

  @Post('channels/:channelId/scripts/generate')
  generateScript(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: GenerateScriptDto,
  ) {
    return this.aiService.generateScript(user.id, channelId, dto);
  }

  @Get('channels/:channelId/scripts')
  listScripts(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
  ) {
    return this.aiService.listScripts(user.id, channelId);
  }
}
