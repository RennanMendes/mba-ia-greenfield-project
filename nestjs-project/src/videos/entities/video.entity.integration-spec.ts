import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;
  let counter = 0;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource.getRepository(User).save({
      email: `video_owner_${++counter}@example.com`,
      password: 'hashed',
    });
    channel = await dataSource.getRepository(Channel).save({
      name: 'owner',
      nickname: `owner_${counter}`,
      user_id: user.id,
    });
  });

  function buildVideo(overrides: Partial<Video> = {}): Partial<Video> {
    return {
      public_id: `pub${++counter}`.padEnd(11, 'x'),
      channel_id: channel.id,
      title: 'Aula 1',
      original_filename: 'aula 1.mp4',
      mime_type: 'video/mp4',
      size_bytes: 10737418240,
      storage_key: 'videos/x/original.mp4',
      ...overrides,
    };
  }

  it('should default the status to uploading and leave processing fields null', async () => {
    const video = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: video.id });

    expect(found.status).toBe(VideoStatus.UPLOADING);
    expect(found.failure_reason).toBeNull();
    expect(found.thumbnail_key).toBeNull();
    expect(found.duration_seconds).toBeNull();
    expect(found.processing_started_at).toBeNull();
    expect(found.created_at).toBeInstanceOf(Date);
  });

  it('should return size_bytes as a number even above 32 bits', async () => {
    const video = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id: video.id });

    expect(found.size_bytes).toBe(10737418240);
  });

  it('should enforce a unique public_id', async () => {
    await videoRepository.save(buildVideo({ public_id: 'abcdefghijk' }));

    await expect(
      videoRepository.save(buildVideo({ public_id: 'abcdefghijk' })),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('should reject a channel_id that does not exist', async () => {
    await expect(
      videoRepository.save(
        buildVideo({ channel_id: '00000000-0000-4000-8000-000000000000' }),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('should reject a title longer than 100 characters', async () => {
    await expect(
      videoRepository.save(buildVideo({ title: 'a'.repeat(101) })),
    ).rejects.toBeDefined();
  });

  it('should store ffprobe metadata as jsonb', async () => {
    const video = await videoRepository.save(
      buildVideo({
        metadata: { format_name: 'mov,mp4', video_codec: 'h264' },
      }),
    );

    const found = await videoRepository.findOneByOrFail({ id: video.id });

    expect(found.metadata).toEqual({
      format_name: 'mov,mp4',
      video_codec: 'h264',
    });
  });
});
