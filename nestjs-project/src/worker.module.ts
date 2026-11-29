import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { configModuleOptions } from './config/config-module-options';
import { ChannelsModule } from './channels/channels.module';
import { DatabaseModule } from './database/database.module';
import { QueueModule } from './queue/queue.module';
import { UsersModule } from './users/users.module';
import { VideoProcessingModule } from './videos/processing/video-processing.module';
import { VideoProcessor } from './videos/processing/video.processor';

/** Root module of the background worker (no HTTP server). */
@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    DatabaseModule,
    // Entity metadata: Video relates to Channel, which relates to User.
    ChannelsModule,
    UsersModule,
    QueueModule,
    VideoProcessingModule,
  ],
  providers: [VideoProcessor],
})
export class WorkerModule {}
