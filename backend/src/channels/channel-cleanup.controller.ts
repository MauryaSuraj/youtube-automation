import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { SessionGuard } from '../common/auth/session.guard';
import { ChannelCleanupService } from './channel-cleanup.service';
import { ExecuteCleanupDto } from './dto/cleanup.dto';

@ApiTags('Channel cleanup')
@ApiCookieAuth()
@Controller({path:'channels/:channelId/cleanup',version:'1'})
@UseGuards(SessionGuard)
export class ChannelCleanupController {
  constructor(private readonly cleanup:ChannelCleanupService){}
  @Get()
  preview(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string){
    return this.cleanup.preview(user.id,channelId);
  }
  @Post()
  execute(@CurrentUser() user:AuthenticatedUser,@Param('channelId') channelId:string,@Body() dto:ExecuteCleanupDto){
    return this.cleanup.execute(user.id,channelId,dto);
  }
}
