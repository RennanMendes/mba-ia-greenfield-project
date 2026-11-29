import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaModule } from '../../media/media.module';
import { QueueModule } from '../../queue/queue.module';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { ReaperScheduler } from './reaper.scheduler';
import { VideoProcessingService } from './video-processing.service';
import { VideoReaperService } from './video-reaper.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    MediaModule,
    QueueModule,
  ],
  providers: [VideoProcessingService, VideoReaperService, ReaperScheduler],
  exports: [VideoProcessingService, VideoReaperService],
})
export class VideoProcessingModule {}
