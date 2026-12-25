import { EpisodeModule } from './episode/episode.module';
import { AutomationModule } from './automation/automation.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthModule } from './health/health.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { AuthModule } from './auth/auth.module';
import { ChannelsModule } from './channels/channels.module';
import { ThrottlerModule } from '@nestjs/throttler';
import { AiModule } from './ai/ai.module';
import { ResearchModule } from './research/research.module';
import { CreativeModule } from './creative/creative.module';
import { MediaModule } from './media/media.module';
import { RenderModule } from './render/render.module';
import { QueueDispatchModule } from './queue/queue-dispatch.module';
import { VideoProjectsModule } from './video-projects/video-projects.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../.env'] }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    PrismaModule,
    RedisModule,
    QueueDispatchModule,
    AuthModule,
    ChannelsModule,
    AiModule,
    ResearchModule,
    CreativeModule,
    MediaModule,
    RenderModule,
    VideoProjectsModule,
    EpisodeModule,
    AutomationModule,
    HealthModule,
  ],
})
export class AppModule {}
