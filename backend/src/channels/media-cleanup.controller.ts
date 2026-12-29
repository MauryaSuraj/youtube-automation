import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { ExecuteMediaCleanupDto } from './dto/media-cleanup.dto';
import { MediaCleanupService } from './media-cleanup.service';

@ApiTags('Media cleanup')
@ApiCookieAuth()
@Controller({path:'channels/:channelId/media-cleanup',version:'1'})
@UseGuards(SessionGuard)
export class MediaCleanupController {
  constructor(private readonly cleanup:MediaCleanupService){}
  @Get()
  preview(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string){
    return this.cleanup.preview(user.id,channelId);
  }
  @Post()
  execute(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string,@Body() dto:ExecuteMediaCleanupDto){
    return this.cleanup.execute(user.id,channelId,dto);
  }
  @Post('retry')
  retry(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string){
    return this.cleanup.retry(user.id,channelId);
  }
}
