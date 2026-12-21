import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { SessionGuard } from '../common/auth/session.guard';
import { AuthenticatedUser } from '../common/auth/auth.types';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { AutomationService } from './automation.service';
@Controller({path:'channels/:channelId/automation',version:'1'})
@UseGuards(SessionGuard)
export class AutomationController {
 constructor(private readonly automation:AutomationService){}
 @Get() get(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) id:string){return this.automation.get(user.id,id);}
 @Post() save(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) id:string,@Body() body:unknown){return this.automation.save(user.id,id,body);}
 @Post('run-now') run(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) id:string){return this.automation.runNow(user.id,id);}
 @Post('runs/:runId/retry') retry(@CurrentUser() user:AuthenticatedUser,@Param('channelId',ParseUUIDPipe) id:string,@Param('runId',ParseUUIDPipe) runId:string,@Body() body:{confirmedStopped?:boolean}){
   return this.automation.retry(user.id,id,runId,body.confirmedStopped===true);
 }
}
