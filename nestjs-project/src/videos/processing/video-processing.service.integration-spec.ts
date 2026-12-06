import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UnrecoverableError } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import videoConfig from '../../config/video.config';
import { StorageBootstrapService } from '../../storage/storage-bootstrap.service';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import {
  createTempDir,
  createTestVideo,
  readImageSize,
} from '../../test/media-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingModule } from './video-processing.module';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoProcessingService (integration)', () => {
  let moduleRef: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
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
        VideoProcessingModule,
      ],
    }).compile();
    await moduleRef.get(StorageBootstrapService).onApplicationBootstrap();
    service = moduleRef.get(VideoProcessingService);
    storage = moduleRef.get(StorageService);
    dataSource = moduleRef.get(DataSource);

    tempDir = await createTempDir();
    const file = await createTestVideo(join(tempDir, 'fixture.mp4'), 10);
    fixture = await readFile(file);
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    // Closes the DataSource and the BullMQ queue connection opened by
    // VideoProcessingModule (via QueueModule); leaving it open hangs Jest.
    await moduleRef.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'processor@example.com',
      password: 'x',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'processor',
      nickname: 'processor',
      user_id: user.id,
    });
    channelId = channel.id;
  });

  async function createProcessingVideo(
    body: Buffer,
    sizeOverride?: number,
  ): Promise<Video> {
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
      size_bytes: sizeOverride ?? body.length,
      storage_key: key,
      status: VideoStatus.PROCESSING,
      processing_started_at: new Date(),
    });
  }

  it('should turn a valid MP4 into a ready video with metadata and thumbnail', async () => {
    const video = await createProcessingVideo(fixture);

    await service.process(video.id);

    const found = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(found.status).toBe(VideoStatus.READY);
    expect(found.duration_seconds).toBeGreaterThan(9);
    expect(found.width).toBe(320);
    expect(found.height).toBe(240);
    expect(found.metadata?.video_codec).toBe('h264');
    expect(found.thumbnail_key).toBe(`videos/${video.id}/thumbnail.jpg`);

    const thumbnailPath = join(tempDir, 'downloaded-thumb.jpg');
    await storage.downloadToFile(found.thumbnail_key as string, thumbnailPath);
    expect(await readImageSize(thumbnailPath)).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it('should fail with PROBE_FAILED for an object that is not a video and keep the original', async () => {
    const video = await createProcessingVideo(Buffer.from('not a video'));

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    const found = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(found.status).toBe(VideoStatus.FAILED);
    expect(found.failure_reason).toBe('PROBE_FAILED');
    expect(await storage.headObject(video.storage_key)).not.toBeNull();
  });

  it('should fail with SIZE_MISMATCH when the object size differs from the declaration', async () => {
    const video = await createProcessingVideo(fixture, fixture.length + 1);

    await expect(service.process(video.id)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    const found = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(found.failure_reason).toBe('SIZE_MISMATCH');
  });

  it('should be a no-op when reprocessing a ready video', async () => {
    const video = await createProcessingVideo(fixture);
    await service.process(video.id);
    const first = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });

    await service.process(video.id);

    const second = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(second.updated_at).toEqual(first.updated_at);
    expect(second.status).toBe(VideoStatus.READY);
  });

  it('should leave the status untouched on a transient storage failure', async () => {
    const video = await createProcessingVideo(fixture);
    jest
      .spyOn(storage, 'headObject')
      .mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(service.process(video.id)).rejects.toThrow(
      'storage unavailable',
    );

    const found = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(found.status).toBe(VideoStatus.PROCESSING);
  });
});
