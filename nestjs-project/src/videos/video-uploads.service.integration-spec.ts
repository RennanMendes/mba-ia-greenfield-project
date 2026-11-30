import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { VIDEO_QUEUE } from '../queue/queue.constants';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageBootstrapService } from '../storage/storage-bootstrap.service';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoUploadsService (integration)', () => {
  let moduleRef: TestingModule;
  let service: VideoUploadsService;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let userId: string;
  let channelId: string;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig, queueConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await moduleRef.get(StorageBootstrapService).onApplicationBootstrap();
    service = moduleRef.get(VideoUploadsService);
    queue = moduleRef.get<Queue>(getQueueToken(VIDEO_QUEUE));
    storage = moduleRef.get(StorageService);
    dataSource = moduleRef.get(DataSource);
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    // Closes the DataSource and the BullMQ connection from QueueModule.
    await moduleRef.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'uploader@example.com',
      password: 'hashed',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'uploader',
      nickname: 'uploader',
      user_id: user.id,
    });
    userId = user.id;
    channelId = channel.id;
  });

  describe('initUpload', () => {
    it('should persist the draft with the multipart upload id and owner channel', async () => {
      const result = await service.initUpload(userId, {
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1048576,
      });

      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: result.public_id });
      expect(video.status).toBe(VideoStatus.UPLOADING);
      expect(video.channel_id).toBe(channelId);
      expect(video.upload_id).toBeTruthy();
      expect(video.storage_key).toBe(`videos/${video.id}/original.mp4`);
      // The multipart upload really exists in the storage.
      await expect(
        storage.listParts(video.storage_key, video.upload_id as string),
      ).resolves.toEqual([]);
    });

    it('should not persist anything when the size exceeds the limit', async () => {
      await expect(
        service.initUpload(userId, {
          filename: 'aula.mp4',
          mime_type: 'video/mp4',
          size_bytes: 10737418241,
        }),
      ).rejects.toMatchObject({ errorCode: 'FILE_TOO_LARGE' });

      expect(await dataSource.getRepository(Video).count()).toBe(0);
    });

    it('should remove the draft when the storage fails to open the multipart', async () => {
      jest
        .spyOn(storage, 'createMultipartUpload')
        .mockRejectedValueOnce(new Error('storage down'));

      await expect(
        service.initUpload(userId, {
          filename: 'aula.mp4',
          mime_type: 'video/mp4',
          size_bytes: 1048576,
        }),
      ).rejects.toThrow('storage down');

      expect(await dataSource.getRepository(Video).count()).toBe(0);
    });
  });

  describe('presignParts / listUploadedParts', () => {
    it('should accept a part PUT on the presigned URL and list it', async () => {
      const { public_id } = await service.initUpload(userId, {
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1048576,
      });

      const { parts } = await service.presignParts(userId, public_id, {
        part_numbers: [1],
      });
      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(2048, 1),
      });
      const listed = await service.listUploadedParts(userId, public_id);

      expect(response.status).toBe(200);
      expect(listed.parts).toEqual([
        {
          part_number: 1,
          size_bytes: 2048,
          etag: response.headers.get('etag'),
        },
      ]);
    });
  });

  describe('completeUpload / abortUpload', () => {
    async function startUploadWithPart(size = 2048) {
      const { public_id } = await service.initUpload(userId, {
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: size,
      });
      const { parts } = await service.presignParts(userId, public_id, {
        part_numbers: [1],
      });
      const put = await fetch(parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(size, 1),
      });
      return { public_id, etag: put.headers.get('etag') as string };
    }

    it('should verify the parts, mark processing and enqueue one job', async () => {
      const { public_id, etag } = await startUploadWithPart();

      const result = await service.completeUpload(userId, public_id, {
        parts: [{ part_number: 1, etag }],
      });

      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id });
      expect(result.status).toBe('processing');
      expect(video.status).toBe(VideoStatus.PROCESSING);
      expect(video.processing_started_at).toBeInstanceOf(Date);
      expect(video.upload_id).toBeNull();
      expect(await storage.headObject(video.storage_key)).toEqual({
        size: 2048,
      });
      const job = await queue.getJob(video.id);
      expect(job?.data).toEqual({ videoId: video.id });
    });

    it('should recover when a previous attempt already completed the multipart upload', async () => {
      const { public_id, etag } = await startUploadWithPart();
      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id });
      // Simulates a first attempt that completed the upload in the storage
      // and then failed before the database update.
      await storage.completeMultipartUpload(
        video.storage_key,
        video.upload_id as string,
        [{ partNumber: 1, etag }],
      );

      const result = await service.completeUpload(userId, public_id, {
        parts: [{ part_number: 1, etag }],
      });

      expect(result.status).toBe('processing');
      expect(
        (await dataSource.getRepository(Video).findOneByOrFail({ public_id }))
          .status,
      ).toBe(VideoStatus.PROCESSING);
      expect((await queue.getJob(video.id))?.data).toEqual({
        videoId: video.id,
      });
    });

    it('should keep the video uploading when a part is missing', async () => {
      const { public_id } = await service.initUpload(userId, {
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: 2048,
      });

      await expect(
        service.completeUpload(userId, public_id, {
          parts: [{ part_number: 1, etag: 'x' }],
        }),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });

      const video = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id });
      expect(video.status).toBe(VideoStatus.UPLOADING);
      expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 0 });
    });

    it('should let only one of two concurrent completions win', async () => {
      const { public_id, etag } = await startUploadWithPart();
      const dto = { parts: [{ part_number: 1, etag }] };

      const results = await Promise.allSettled([
        service.completeUpload(userId, public_id, dto),
        service.completeUpload(userId, public_id, dto),
      ]);

      const rejected = results.filter((r) => r.status === 'rejected');
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({
        errorCode: 'INVALID_VIDEO_STATE',
      });
      expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
    });

    it('should abort the multipart and remove the draft', async () => {
      const { public_id } = await startUploadWithPart();
      const before = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id });

      await service.abortUpload(userId, public_id);

      expect(await dataSource.getRepository(Video).countBy({ public_id })).toBe(
        0,
      );
      await expect(
        storage.listParts(before.storage_key, before.upload_id as string),
      ).rejects.toBeDefined();
    });
  });
});
