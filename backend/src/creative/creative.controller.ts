import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { CreativeService } from './creative.service';
import { CreateCharacterDto, CharacterAssetDto } from './dto/character.dto';
import { UpdateSceneDto } from './dto/scene.dto';
import { ReviewApprovalDto } from './dto/approval.dto';

@ApiTags('Creative Studio')
@ApiCookieAuth()
@Controller({ path: '', version: '1' })
@UseGuards(SessionGuard)
export class CreativeController {
  constructor(private readonly creative: CreativeService) {}

  @Get('channels/:channelId/characters')
  characters(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
  ) {
    return this.creative.characters(user.id, channelId);
  }

  @Post('channels/:channelId/characters')
  createCharacter(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Body() dto: CreateCharacterDto,
  ) {
    return this.creative.createCharacter(user.id, channelId, dto);
  }

  @Post('channels/:channelId/characters/:characterId/versions')
  newCharacterVersion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('characterId') characterId: string,
    @Body() dto: CreateCharacterDto,
  ) {
    return this.creative.newCharacterVersion(user.id, channelId, characterId, dto);
  }

  @Post('channels/:channelId/characters/:characterId/versions/:version/assets')
  addCharacterAsset(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('characterId') characterId: string,
    @Param('version', ParseIntPipe) version: number,
    @Body() dto: CharacterAssetDto,
  ) {
    return this.creative.addCharacterAsset(
      user.id,
      channelId,
      characterId,
      version,
      dto,
    );
  }

  @Post('channels/:channelId/scripts/:scriptId/scenes/breakdown')
  sceneBreakdown(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
  ) {
    return this.creative.sceneBreakdown(user.id, channelId, scriptId);
  }

  @Get('channels/:channelId/scripts/:scriptId/scenes')
  scenes(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
  ) {
    return this.creative.scenes(user.id, channelId, scriptId);
  }

  @Patch('channels/:channelId/scripts/:scriptId/scenes/:sceneId')
  updateScene(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
    @Param('sceneId') sceneId: string,
    @Body() dto: UpdateSceneDto,
  ) {
    return this.creative.updateScene(
      user.id,
      channelId,
      scriptId,
      sceneId,
      dto,
    );
  }

  @Get('channels/:channelId/scripts/:scriptId/versions')
  scriptVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('channelId') channelId: string,
    @Param('scriptId') scriptId: string,
  ) {
    return this.creative.scriptVersions(user.id, channelId, scriptId);
  }

  @Get('approvals')
  approvals(
    @CurrentUser() user: AuthenticatedUser,
    @Query('status') status?: string,
    @Query('channelId') channelId?: string,
  ) {
    return this.creative.approvals(user.id, status, channelId);
  }

  @Post('approvals/:approvalId/review')
  reviewApproval(
    @CurrentUser() user: AuthenticatedUser,
    @Param('approvalId') approvalId: string,
    @Body() dto: ReviewApprovalDto,
  ) {
    return this.creative.reviewApproval(user.id, approvalId, dto);
  }
}
