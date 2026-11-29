import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { UnrecoverableError, Worker, type Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import queueConfig from '../config/queue.config';
import { PROCESS_VIDEO_JOB, VIDEO_QUEUE } from './queue.constants';
import { QueueModule } from './queue.module';
import { VideoQueueProducer } from './video-queue.producer';

describe('VideoQueueProducer (integration)', () => {
  let moduleRef: TestingModule;
  let producer: VideoQueueProducer;
  let queue: Queue;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
    }).compile();
    producer = moduleRef.get(VideoQueueProducer);
    queue = moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await moduleRef.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  it('should create one process-video job with jobId = videoId', async () => {
    const videoId = randomUUID();

    await producer.enqueueProcessing(videoId);

    const job = await queue.getJob(videoId);
    expect(job?.name).toBe(PROCESS_VIDEO_JOB);
    expect(job?.data).toEqual({ videoId });
    expect(job?.id).toBe(videoId);
  });

  it('should keep a single job when the same video is enqueued twice', async () => {
    const videoId = randomUUID();

    await producer.enqueueProcessing(videoId);
    await producer.enqueueProcessing(videoId);

    expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
  });

  it('should configure 3 attempts with exponential backoff of 1000 ms', async () => {
    const videoId = randomUUID();

    await producer.enqueueProcessing(videoId);

    const job = await queue.getJob(videoId);
    expect(job?.opts.attempts).toBe(3);
    expect(job?.opts.backoff).toEqual({ type: 'exponential', delay: 1000 });
  });

  it('should report an active job only for videos that have one', async () => {
    const queued = randomUUID();
    await producer.enqueueProcessing(queued);

    expect(await producer.hasActiveJob(queued)).toBe(true);
    expect(await producer.hasActiveJob(randomUUID())).toBe(false);
  });

  it('should re-enqueue a video whose previous job failed', async () => {
    const videoId = randomUUID();
    await producer.enqueueProcessing(videoId);
    // A worker that fails the job permanently leaves a retained failed job.
    const worker = new Worker(
      VIDEO_QUEUE,
      () => Promise.reject(new UnrecoverableError('boom')),
      { connection: { host: process.env.REDIS_HOST ?? 'redis', port: 6379 } },
    );
    await new Promise((resolve) => worker.on('failed', resolve));
    await worker.close();
    expect(await (await queue.getJob(videoId))?.isFailed()).toBe(true);

    await producer.enqueueProcessing(videoId);

    expect(await producer.hasActiveJob(videoId)).toBe(true);
  });
});
