import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../../config/queue.config';
import videoConfig from '../../config/video.config';
import {
  REAP_VIDEOS_JOB,
  REAPER_SCHEDULER_ID,
  VIDEO_QUEUE,
} from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import { ReaperScheduler } from './reaper.scheduler';

describe('ReaperScheduler (integration)', () => {
  async function bootAndGetQueue() {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, videoConfig],
        }),
        QueueModule,
      ],
      providers: [ReaperScheduler],
    }).compile();
    await moduleRef.init();
    return {
      moduleRef,
      queue: moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE)),
    };
  }

  it('should keep a single scheduler with a 15-minute interval after two boots', async () => {
    const first = await bootAndGetQueue();
    await first.queue.obliterate({ force: true });
    await first.moduleRef.get(ReaperScheduler).onApplicationBootstrap();
    const second = await bootAndGetQueue();

    const schedulers = await second.queue.getJobSchedulers();

    const reaper = schedulers.filter((s) => s.key === REAPER_SCHEDULER_ID);
    expect(reaper).toHaveLength(1);
    expect(reaper[0].every).toBe(15 * 60 * 1000);
    expect(reaper[0].name).toBe(REAP_VIDEOS_JOB);

    await second.queue.obliterate({ force: true });
    await first.moduleRef.close();
    await second.moduleRef.close();
  });
});
