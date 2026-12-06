import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Queue } from 'bullmq';
import videoConfig from '../../config/video.config';
import {
  REAP_VIDEOS_JOB,
  REAPER_SCHEDULER_ID,
  VIDEO_QUEUE,
} from '../../queue/queue.constants';

const MINUTE_MS = 60 * 1000;

/** Registers the repeatable reaper job; idempotent on every worker boot. */
@Injectable()
export class ReaperScheduler implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(VIDEO_QUEUE) private readonly queue: Queue,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      REAPER_SCHEDULER_ID,
      { every: this.config.reaperIntervalMinutes * MINUTE_MS },
      {
        name: REAP_VIDEOS_JOB,
        opts: { removeOnComplete: true, removeOnFail: { age: 24 * 3600 } },
      },
    );
  }
}
