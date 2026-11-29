import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import videoConfig from '../../config/video.config';
import { VideoQueueProducer } from '../../queue/video-queue.producer';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Periodic cleanup run by the worker (phase-03-videos/TD-03): aborts uploads
 * abandoned in `uploading` and re-enqueues videos stuck in `processing`.
 * It runs as a background job, so a failure on one video is logged and the
 * batch continues instead of crashing the worker.
 */
@Injectable()
export class VideoReaperService {
  private readonly logger = new Logger(VideoReaperService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly videoQueueProducer: VideoQueueProducer,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async run(): Promise<{ expiredUploads: number; requeued: number }> {
    const expiredUploads = await this.reapStaleUploads();
    const requeued = await this.reapStuckProcessing();
    this.logger.log(
      `Reaper finished: ${expiredUploads} expired uploads, ${requeued} videos re-enqueued`,
    );
    return { expiredUploads, requeued };
  }

  /** Aborts `uploading` videos older than the upload expiration window. */
  async reapStaleUploads(): Promise<number> {
    const cutoff = new Date(
      Date.now() - this.config.uploadExpirationHours * HOUR_MS,
    );
    const stale = await this.videoRepository.find({
      where: { status: VideoStatus.UPLOADING, created_at: LessThan(cutoff) },
    });

    let reaped = 0;
    for (const video of stale) {
      try {
        if (video.upload_id) {
          await this.abortQuietly(video.storage_key, video.upload_id);
        }
        const result = await this.videoRepository.update(
          { id: video.id, status: VideoStatus.UPLOADING },
          {
            status: VideoStatus.FAILED,
            failure_reason: 'UPLOAD_EXPIRED',
            upload_id: null,
          },
        );
        reaped += result.affected ?? 0;
      } catch (error) {
        this.logger.error(
          `Could not expire upload of video ${video.id}: ${String(error)}`,
        );
      }
    }
    return reaped;
  }

  /** Re-enqueues `processing` videos with no active job past the timeout. */
  async reapStuckProcessing(): Promise<number> {
    const cutoff = new Date(
      Date.now() - this.config.processingTimeoutHours * HOUR_MS,
    );
    const stuck = await this.videoRepository.find({
      where: {
        status: VideoStatus.PROCESSING,
        processing_started_at: LessThan(cutoff),
      },
    });

    let requeued = 0;
    for (const video of stuck) {
      try {
        if (await this.videoQueueProducer.hasActiveJob(video.id)) continue;
        await this.videoQueueProducer.enqueueProcessing(video.id);
        // Restart the window so the same video is not re-enqueued every run.
        await this.videoRepository.update(
          { id: video.id },
          { processing_started_at: new Date() },
        );
        requeued++;
      } catch (error) {
        this.logger.error(
          `Could not re-enqueue video ${video.id}: ${String(error)}`,
        );
      }
    }
    return requeued;
  }

  /** The multipart upload may already be gone from the storage. */
  private async abortQuietly(key: string, uploadId: string): Promise<void> {
    try {
      await this.storageService.abortMultipartUpload(key, uploadId);
    } catch (error) {
      if ((error as { name?: string }).name !== 'NoSuchUpload') {
        throw error;
      }
    }
  }
}
