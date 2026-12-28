import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Res, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { SessionGuard } from '../common/auth/session.guard';
import { EpisodeService } from './episode.service';
import { StoryImportService } from './story-import.service';
import type { Upload } from './story-import-extractor';

@ApiTags('Guided episode studio')
@ApiCookieAuth()
@UseGuards(SessionGuard)
@Controller({path:'channels/:channelId/video-projects/:projectId/episode',version:'1'})
export class EpisodeController {
  constructor(private readonly episodes:EpisodeService,private readonly imports:StoryImportService){}
  @Get()
  get(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.episodes.get(u.id,c,p)}
  @Post()
  start(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body() b:unknown){return this.episodes.start(u.id,c,p,b)}
  @Post('import/preview')
  @UseInterceptors(FilesInterceptor('files',5,{limits:{fileSize:10*1024*1024,files:5,fields:0,parts:5}}))
  previewImport(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@UploadedFiles()files:Upload[]){return this.imports.preview(u.id,c,p,files??[])}
  @Post('import/start')
  startImport(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.imports.start(u.id,c,p,b)}
  @Get('import')
  importStatus(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.imports.status(u.id,c,p)}
  @Post('import/resume')
  resumeImport(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.imports.resume(u.id,c,p,b)}
  @Post('import/pause')
  pauseImport(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.imports.pause(u.id,c,p)}
  @Post('pilot')
  pilot(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.episodes.startPilot(u.id,c,p,b)}
  @Post('stages/:stage/save')
  save(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('stage')s:string,@Body()b:unknown){return this.episodes.save(u.id,c,p,s,b)}
  @Post('stages/:stage/generate')
  generate(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('stage')s:string,@Body()b:unknown){return this.episodes.generate(u.id,c,p,s,b)}
  @Post('stages/:stage/approve')
  approve(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('stage')s:string,@Body()b:unknown){return this.episodes.approve(u.id,c,p,s,b)}
  @Post('characters/use-library')
  useLibrary(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.episodes.useLibraryCharacter(u.id,c,p,b)}
  @Get('library/environments')
  environments(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string){return this.episodes.environmentLibrary(u.id,c,p)}
  @Post('references/:key/reuse')
  reuse(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Body()b:unknown){return this.episodes.reuseEnvironment(u.id,c,p,k,b)}
  @Post('references/:key/generate')
  generateReference(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Body()b:unknown){return this.episodes.generateReference(u.id,c,p,k,b)}
  @Post('references/:key/upload')
  @UseInterceptors(FileInterceptor('file',{limits:{fileSize:10*1024*1024,files:1,fields:1,parts:3}}))
  upload(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Body('revision')r:string,@UploadedFile()f?:{buffer:Buffer}){return this.episodes.uploadReference(u.id,c,p,k,r,f?.buffer)}
  @Post('references/:key/prepare-cutout')
  prepareCutout(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Body()b:unknown){return this.episodes.prepareReferenceCutout(u.id,c,p,k,b)}
  @Post('references/:key/review')
  review(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Body()b:unknown){return this.episodes.reviewReference(u.id,c,p,k,b)}
  @Get('references/:key/file')
  async file(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Param('key')k:string,@Res()res:Response){
    const {file,mime}=await this.episodes.referenceFile(u.id,c,p,k);
    res.setHeader('Cache-Control','private, no-store');res.type(mime).sendFile(file);
  }
  @Post('handoff')
  handoff(@CurrentUser() u:AuthenticatedUser,@Param('channelId',ParseUUIDPipe)c:string,@Param('projectId',ParseUUIDPipe)p:string,@Body()b:unknown){return this.episodes.handoff(u.id,c,p,b)}
}
