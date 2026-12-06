import { randomUUID } from 'node:crypto';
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
import { StorageBootstrapService } from '../../storage/storage-bootstrap.service';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';
import { VideoReaperService } from './video-reaper.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const HOUR_MS = 60 * 60 * 1000;

describe('VideoReaperService (integration)', () => {
  let moduleRef: TestingModule;
  let reaper: VideoReaperService;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let channelId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideoProcessingModule,
      ],
    }).compile();
    await moduleRef.get(StorageBootstrapService).onApplicationBootstrap();
    reaper = moduleRef.get(VideoReaperService);
    storage = moduleRef.get(StorageService);
    queue = moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE));
    dataSource = moduleRef.get(DataSource);
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await moduleRef.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'reaper@example.com',
      password: 'x',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'reaper',
      nickname: 'reaper',
      user_id: user.id,
    });
    channelId = channel.id;
  });

  async function createVideo(overrides: Partial<Video>): Promise<Video> {
    const id = randomUUID();
    return dataSource.getRepository(Video).save({
      id,
      public_id: id.replace(/-/g, '').slice(0, 11),
      channel_id: channelId,
      title: 'Aula',
      original_filename: 'aula.mp4',
      mime_type: 'video/mp4',
      size_bytes: 1000,
      storage_key: `videos/${id}/original.mp4`,
      ...overrides,
    });
  }

  const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR_MS);
  const reload = (id: string) =>
    dataSource.getRepository(Video).findOneByOrFail({ id });

  async function createUploadingVideo(hours: number): Promise<Video> {
    const id = randomUUID();
    const key = `videos/${id}/original.mp4`;
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const video = await createVideo({
      id,
      storage_key: key,
      upload_id: uploadId,
      status: VideoStatus.UPLOADING,
    });
    await dataSource
      .getRepository(Video)
      .update({ id: video.id }, { created_at: hoursAgo(hours) });
    return reload(video.id);
  }

  describe('reapStaleUploads', () => {
    it('should expire uploads older than 24 hours and abort their multipart', async () => {
      const stale = await createUploadingVideo(25);

      const count = await reaper.reapStaleUploads();

      const found = await reload(stale.id);
      expect(count).toBe(1);
      expect(found.status).toBe(VideoStatus.FAILED);
      expect(found.failure_reason).toBe('UPLOAD_EXPIRED');
      expect(found.upload_id).toBeNull();
      await expect(
        storage.listParts(stale.storage_key, stale.upload_id as string),
      ).rejects.toBeDefined();
    });

    it('should leave recent uploads untouched', async () => {
      const recent = await createUploadingVideo(2);

      const count = await reaper.reapStaleUploads();

      expect(count).toBe(0);
      expect((await reload(recent.id)).status).toBe(VideoStatus.UPLOADING);
    });

    it('should expire an upload whose multipart no longer exists in the storage', async () => {
      const stale = await createUploadingVideo(30);
      await storage.abortMultipartUpload(
        stale.storage_key,
        stale.upload_id as string,
      );

      await reaper.reapStaleUploads();

      expect((await reload(stale.id)).failure_reason).toBe('UPLOAD_EXPIRED');
    });

    it('should keep going when one video cannot be expired', async () => {
      const first = await createUploadingVideo(30);
      const second = await createUploadingVideo(31);
      jest
        .spyOn(storage, 'abortMultipartUpload')
        .mockRejectedValueOnce(new Error('storage down'));

      const count = await reaper.reapStaleUploads();

      const statuses = [
        (await reload(first.id)).status,
        (await reload(second.id)).status,
      ];
      expect(count).toBe(1);
      expect(statuses.sort()).toEqual([
        VideoStatus.FAILED,
        VideoStatus.UPLOADING,
      ]);
    });
  });

  describe('reapStuckProcessing', () => {
    it('should re-enqueue a processing video older than 1 hour that has no job', async () => {
      const stuck = await createVideo({
        status: VideoStatus.PROCESSING,
        processing_started_at: hoursAgo(2),
      });

      const count = await reaper.reapStuckProcessing();

      expect(count).toBe(1);
      expect((await queue.getJob(stuck.id))?.data).toEqual({
        videoId: stuck.id,
      });
      expect(
        (await reload(stuck.id)).processing_started_at?.getTime(),
      ).toBeGreaterThan(Date.now() - 60 * 1000);
    });

    it('should not re-enqueue a video that already has an active job', async () => {
      const stuck = await createVideo({
        status: VideoStatus.PROCESSING,
        processing_started_at: hoursAgo(2),
      });
      await queue.add(
        'process-video',
        { videoId: stuck.id },
        {
          jobId: stuck.id,
        },
      );
      const before = (await reload(stuck.id)).processing_started_at;

      const count = await reaper.reapStuckProcessing();

      expect(count).toBe(0);
      expect((await reload(stuck.id)).processing_started_at).toEqual(before);
    });

    it('should ignore videos processing for less than an hour', async () => {
      await createVideo({
        status: VideoStatus.PROCESSING,
        processing_started_at: hoursAgo(0.5),
      });

      expect(await reaper.reapStuckProcessing()).toBe(0);
    });
  });

  describe('run', () => {
    it('should run both routines and report the counts', async () => {
      await createUploadingVideo(26);
      await createVideo({
        status: VideoStatus.PROCESSING,
        processing_started_at: hoursAgo(3),
      });

      expect(await reaper.run()).toEqual({ expiredUploads: 1, requeued: 1 });
    });
  });
});
