import { CharacterStudioService } from './character-studio.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Res,
  UseInterceptors,
  UploadedFile,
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
  constructor(private readonly creative: CreativeService,private readonly studio:CharacterStudioService) {}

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

  @Post('channels/:channelId/characters/draft-profile')
  draftProfile(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Body() body:unknown){
    return this.studio.draft(u.id,c,body);
  }
  @Post('channels/:channelId/characters/:id/versions/:version/views/:view/generate')
  generateView(@CurrentUser()u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('id',ParseUUIDPipe)i:string,@Param('version',ParseIntPipe)v:number,@Param('view')view:string,@Body()body:unknown){
    return this.studio.generate(u.id,c,i,v,view,body);
  }
  @Post('channels/:channelId/characters/:id/versions/:version/views/:view/upload')
  @UseInterceptors(FileInterceptor('file',{limits:{fileSize:15*1024*1024,files:1,fields:1,parts:3}}))
  uploadView(@CurrentUser()u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('id',ParseUUIDPipe)i:string,@Param('version',ParseIntPipe)v:number,@Param('view')view:string,@Body('revision')revision:string,@UploadedFile()f?:{buffer:Buffer}){
    return this.studio.upload(u.id,c,i,v,view,revision,f?.buffer);
  }
  @Post('channels/:channelId/characters/:id/versions/:version/views/:view/review')
  reviewView(@CurrentUser()u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('id',ParseUUIDPipe)i:string,@Param('version',ParseIntPipe)v:number,@Param('view')view:string,@Body()body:unknown){
    return this.studio.review(u.id,c,i,v,view,body);
  }
  @Post('channels/:channelId/characters/:id/versions/:version/compile-sheet')
  compile(@CurrentUser()u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('id',ParseUUIDPipe)i:string,@Param('version',ParseIntPipe)v:number,@Body()body:unknown){
    return this.studio.compile(u.id,c,i,v,body);
  }
  @Get('channels/:channelId/characters/:id/assets/:assetId/file')
  async assetFile(@CurrentUser()u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('id',ParseUUIDPipe)i:string,@Param('assetId',ParseUUIDPipe)a:string,@Res()res:Response){
    const {file,mime}=await this.studio.file(u.id,c,i,a);
    res.setHeader('X-Content-Type-Options','nosniff');res.type(mime).sendFile(file);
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
