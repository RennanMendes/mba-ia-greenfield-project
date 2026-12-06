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
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideosService (integration)', () => {
  let moduleRef: TestingModule;
  let service: VideosService;
  let dataSource: DataSource;
  let ownerId: string;
  let otherId: string;
  let video: Video;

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
    service = moduleRef.get(VideosService);
    dataSource = moduleRef.get(DataSource);
  });

  afterAll(async () => {
    // Closes the DataSource and the BullMQ connection from QueueModule.
    await moduleRef.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const users = dataSource.getRepository(User);
    const channels = dataSource.getRepository(Channel);
    const owner = await users.save({ email: 'o@example.com', password: 'x' });
    const other = await users.save({ email: 'x@example.com', password: 'x' });
    const ownerChannel = await channels.save({
      name: 'owner',
      nickname: 'owner',
      user_id: owner.id,
    });
    await channels.save({
      name: 'other',
      nickname: 'other',
      user_id: other.id,
    });
    ownerId = owner.id;
    otherId = other.id;
    video = await dataSource.getRepository(Video).save({
      public_id: 'aBcDeFgHiJk',
      channel_id: ownerChannel.id,
      title: 'Aula',
      original_filename: 'aula.mp4',
      mime_type: 'video/mp4',
      size_bytes: 1000,
      storage_key: 'videos/x/original.mp4',
    });
  });

  describe('findOwnedOrFail', () => {
    it('should return the video to its owner', async () => {
      const found = await service.findOwnedOrFail(ownerId, video.public_id);

      expect(found.id).toBe(video.id);
    });

    it('should hide the video from another user', async () => {
      await expect(
        service.findOwnedOrFail(otherId, video.public_id),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });

    it('should raise not found for an unknown public id', async () => {
      await expect(
        service.findOwnedOrFail(ownerId, 'zzzzzzzzzzz'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });

    it('should raise not found for a malformed public id', async () => {
      await expect(
        service.findOwnedOrFail(ownerId, 'abc'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });
  });

  describe('findReadableOrFail', () => {
    const owner = () => ({ sub: ownerId, email: 'o@example.com' });
    const stranger = () => ({ sub: otherId, email: 'x@example.com' });

    it('should expose a ready video, with its channel, to anonymous callers', async () => {
      await dataSource
        .getRepository(Video)
        .update({ id: video.id }, { status: VideoStatus.READY });

      const found = await service.findReadableOrFail(
        undefined,
        video.public_id,
      );

      expect(found.isOwner).toBe(false);
      expect(found.video.channel.nickname).toBe('owner');
    });

    it('should show a non-ready video only to its owner', async () => {
      const asOwner = await service.findReadableOrFail(
        owner(),
        video.public_id,
      );

      expect(asOwner.isOwner).toBe(true);
      await expect(
        service.findReadableOrFail(stranger(), video.public_id),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
      await expect(
        service.findReadableOrFail(undefined, video.public_id),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });
  });
});
