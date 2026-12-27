import { Module } from '@nestjs/common';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { ChannelCleanupController } from './channel-cleanup.controller';
import { ChannelCleanupService } from './channel-cleanup.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [ChannelsController, ChannelCleanupController],
  providers: [ChannelsService, ChannelCleanupService, SessionGuard],
})
export class ChannelsModule {}
