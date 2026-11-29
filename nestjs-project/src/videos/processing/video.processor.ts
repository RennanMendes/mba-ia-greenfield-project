import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import {
  PROCESS_VIDEO_JOB,
  REAP_VIDEOS_JOB,
  VIDEO_QUEUE,
} from '../../queue/queue.constants';
import type { VideoProcessingJobData } from '../../queue/video-job.types';
import { VideoProcessingService } from './video-processing.service';
import { VideoReaperService } from './video-reaper.service';

@Processor(VIDEO_QUEUE, { concurrency: 2 })
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(
    private readonly videoProcessingService: VideoProcessingService,
    private readonly videoReaperService: VideoReaperService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case PROCESS_VIDEO_JOB:
        return this.videoProcessingService.process(
          (job.data as VideoProcessingJobData).videoId,
        );
      case REAP_VIDEOS_JOB:
        await this.videoReaperService.run();
        return;
      default:
        throw new UnrecoverableError(`Unknown job "${job.name}"`);
    }
  }

  /**
   * When the last attempt of a processing job fails, the video is marked
   * `failed`. (Permanent failures were already marked by the service, so this
   * update is then a no-op: it only touches videos still in `processing`.)
   */
  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    if (!job || job.name !== PROCESS_VIDEO_JOB) return;
    const attempts = job.opts.attempts ?? 1;
    this.logger.warn(
      `Job ${job.id} failed (attempt ${job.attemptsMade}/${attempts}): ${error.message}`,
    );
    if (job.attemptsMade >= attempts) {
      const { videoId } = job.data as VideoProcessingJobData;
      await this.videoProcessingService.markFailed(
        videoId,
        'RETRIES_EXHAUSTED',
      );
    }
  }
}
