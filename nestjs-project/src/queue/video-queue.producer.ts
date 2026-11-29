import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  ACTIVE_JOB_STATES,
  PROCESS_VIDEO_JOB,
  PROCESS_VIDEO_JOB_OPTIONS,
  VIDEO_QUEUE,
} from './queue.constants';
import type { VideoProcessingJobData } from './video-job.types';

@Injectable()
export class VideoQueueProducer {
  constructor(@InjectQueue(VIDEO_QUEUE) private readonly queue: Queue) {}

  /**
   * Enqueues the processing of a video. `jobId = videoId` makes the call
   * idempotent while the job exists in the queue.
   */
  async enqueueProcessing(videoId: string): Promise<void> {
    // A failed job is kept for a while and would make queue.add() ignore the
    // same jobId, so a video could never be re-enqueued by the reaper.
    const previous = await this.queue.getJob(videoId);
    if (previous && (await previous.isFailed())) {
      await previous.remove();
    }
    await this.queue.add(
      PROCESS_VIDEO_JOB,
      { videoId } satisfies VideoProcessingJobData,
      { ...PROCESS_VIDEO_JOB_OPTIONS, jobId: videoId },
    );
  }

  /** True when the video still has a waiting, active or delayed job. */
  async hasActiveJob(videoId: string): Promise<boolean> {
    const job = await this.queue.getJob(videoId);
    if (!job) return false;
    const state = await job.getState();
    return (ACTIVE_JOB_STATES as readonly string[]).includes(state);
  }
}
