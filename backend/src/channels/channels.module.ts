import { Module } from '@nestjs/common';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [ChannelsController],
  providers: [ChannelsService, SessionGuard],
})
export class ChannelsModule {}
