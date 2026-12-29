import { Module } from '@nestjs/common';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { ChannelCleanupController } from './channel-cleanup.controller';
import { ChannelCleanupService } from './channel-cleanup.service';
import { MediaCleanupController } from './media-cleanup.controller';
import { MediaCleanupService } from './media-cleanup.service';
import { SessionGuard } from '../common/auth/session.guard';

@Module({
  controllers: [ChannelsController, ChannelCleanupController, MediaCleanupController],
  providers: [ChannelsService, ChannelCleanupService, MediaCleanupService, SessionGuard],
})
export class ChannelsModule {}
