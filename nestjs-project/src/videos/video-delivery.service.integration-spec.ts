import { randomUUID } from 'node:crypto';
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
import { VideoDeliveryService } from './video-delivery.service';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoDeliveryService (integration)', () => {
  let moduleRef: TestingModule;
  let service: VideoDeliveryService;
  let storage: StorageService;
  let dataSource: DataSource;
  let video: Video;
  const content = Buffer.alloc(4096, 5);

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
    service = moduleRef.get(VideoDeliveryService);
    storage = moduleRef.get(StorageService);
    dataSource = moduleRef.get(DataSource);
  });

  afterAll(async () => {
    // Closes the DataSource and the BullMQ connection from QueueModule.
    await moduleRef.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: 'delivery@example.com',
      password: 'x',
    });
    const channel = await dataSource.getRepository(Channel).save({
      name: 'delivery',
      nickname: 'delivery',
      user_id: user.id,
    });
    const id = randomUUID();
    await storage.putObject(`videos/${id}/original.mp4`, content, 'video/mp4');
    await storage.putObject(
      `videos/${id}/thumbnail.jpg`,
      Buffer.from('jpeg'),
      'image/jpeg',
    );
    video = await dataSource.getRepository(Video).save({
      id,
      public_id: 'deliveryVid',
      channel_id: channel.id,
      title: 'Aula',
      original_filename: 'aula 1.mp4',
      mime_type: 'video/mp4',
      size_bytes: content.length,
      storage_key: `videos/${id}/original.mp4`,
      thumbnail_key: `videos/${id}/thumbnail.jpg`,
      status: VideoStatus.READY,
    });
  });

  it('should return a stream URL that serves ranged reads', async () => {
    const { url, expires_in } = await service.getStreamUrl(
      undefined,
      video.public_id,
    );

    const response = await fetch(url, { headers: { Range: 'bytes=0-1023' } });

    expect(expires_in).toBe(3600);
    expect(response.status).toBe(206);
    expect((await response.arrayBuffer()).byteLength).toBe(1024);
  });

  it('should return a download URL that forces an attachment with the original name', async () => {
    const { url } = await service.getDownloadUrl(undefined, video.public_id);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    const disposition = response.headers.get('content-disposition');
    expect(disposition).toContain('attachment');
    expect(disposition).toContain('aula 1.mp4');
  });

  it('should return a thumbnail URL that serves a JPEG', async () => {
    const { url } = await service.getThumbnailUrl(undefined, video.public_id);

    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
  });

  it('should refuse a signed URL that was tampered with', async () => {
    const { url } = await service.getStreamUrl(undefined, video.public_id);

    const response = await fetch(
      url.replace('X-Amz-Signature=', 'X-Amz-Signature=0'),
    );

    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
