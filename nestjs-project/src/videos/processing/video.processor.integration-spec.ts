import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import videoConfig from '../../config/video.config';
import { VIDEO_QUEUE } from '../../queue/queue.constants';
import { QueueModule } from '../../queue/queue.module';
import { VideoQueueProducer } from '../../queue/video-queue.producer';
import { StorageBootstrapService } from '../../storage/storage-bootstrap.service';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createTempDir, createTestVideo } from '../../test/media-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessor } from './video.processor';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 25000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

describe('VideoProcessor + queue (integration)', () => {
  let moduleRef: TestingModule;
  let producer: VideoQueueProducer;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let channelId: string;
  let tempDir: string;
  let fixture: Buffer;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        QueueModule,
        VideoProcessingModule,
      ],
      providers: [VideoProcessor],
    }).compile();
    await moduleRef.init();
    await moduleRef.get(StorageBootstrapService).onApplicationBootstrap();
    producer = moduleRef.get(VideoQueueProducer);
    storage = moduleRef.get(StorageService);
    queue = moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE));
    dataSource = moduleRef.get(DataSource);

    tempDir = await createTempDir();
    fixture = await readFile(
      await createTestVideo(join(tempDir, 'fixture.mp4'), 5),
    );
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await moduleRef.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'worker@example.com',
      password: 'x',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'worker',
      nickname: 'worker',
      user_id: user.id,
    });
    channelId = channel.id;
  });

  async function createProcessingVideo(body: Buffer): Promise<Video> {
    const id = randomUUID();
    const key = `videos/${id}/original.mp4`;
    await storage.putObject(key, body, 'video/mp4');
    return dataSource.getRepository(Video).save({
      id,
      public_id: id.replace(/-/g, '').slice(0, 11),
      channel_id: channelId,
      title: 'Aula',
      original_filename: 'aula.mp4',
      mime_type: 'video/mp4',
      size_bytes: body.length,
      storage_key: key,
      status: VideoStatus.PROCESSING,
      processing_started_at: new Date(),
    });
  }

  const reload = (id: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  it('should process an enqueued video until it is ready', async () => {
    const video = await createProcessingVideo(fixture);

    await producer.enqueueProcessing(video.id);

    const result = await waitFor(
      () => reload(video.id),
      (v) => v.status !== VideoStatus.PROCESSING,
    );
    expect(result.status).toBe(VideoStatus.READY);
    expect(result.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);
  });

  it('should leave an invalid file failed with its reason', async () => {
    const video = await createProcessingVideo(Buffer.from('not a video'));

    await producer.enqueueProcessing(video.id);

    const result = await waitFor(
      () => reload(video.id),
      (v) => v.status !== VideoStatus.PROCESSING,
    );
    expect(result.status).toBe(VideoStatus.FAILED);
    expect(result.failure_reason).toBe('PROBE_FAILED');
  });

  it('should retry transient failures and end failed with RETRIES_EXHAUSTED', async () => {
    const video = await createProcessingVideo(fixture);
    const headObject = jest
      .spyOn(storage, 'headObject')
      .mockRejectedValue(new Error('storage unavailable'));

    await producer.enqueueProcessing(video.id);

    const result = await waitFor(
      () => reload(video.id),
      (v) => v.status !== VideoStatus.PROCESSING,
    );
    expect(result.status).toBe(VideoStatus.FAILED);
    expect(result.failure_reason).toBe('RETRIES_EXHAUSTED');
    expect(headObject).toHaveBeenCalledTimes(3);
    headObject.mockRestore();
  }, 40000);
});
