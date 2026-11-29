import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueModule } from './queue.module';
import { VIDEO_QUEUE } from './queue.constants';
import { VideoQueueProducer } from './video-queue.producer';

describe('QueueModule', () => {
  it('should compile with the BullMQ queue and the producer', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [queueConfig],
        }),
        QueueModule,
      ],
    }).compile();

    expect(moduleRef.get(VideoQueueProducer)).toBeDefined();
    const queue = moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE));
    expect(queue.name).toBe(VIDEO_QUEUE);
    await moduleRef.close();
  });
});
