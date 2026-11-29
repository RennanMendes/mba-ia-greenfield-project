import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ChannelsService } from '../channels/channels.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

describe('VideosService', () => {
  let service: VideosService;
  const repository = { findOne: jest.fn() };
  const channels = { findByUserId: jest.fn() };
  const owner = { sub: 'owner-user', email: 'o@example.com' };
  const stranger = { sub: 'other-user', email: 'x@example.com' };

  function videoWith(status: VideoStatus) {
    return { status, channel: { user_id: 'owner-user' } };
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: ChannelsService, useValue: channels },
      ],
    }).compile();
    service = moduleRef.get(VideosService);
  });

  describe('findReadableOrFail', () => {
    it.each([
      ['an anonymous caller', undefined],
      ['another user', stranger],
      ['the owner', owner],
    ])('should return a ready video to %s', async (_label, requester) => {
      repository.findOne.mockResolvedValue(videoWith(VideoStatus.READY));

      const result = await service.findReadableOrFail(requester, 'aBcDeFgHiJk');

      expect(result.video.status).toBe(VideoStatus.READY);
      expect(result.isOwner).toBe(requester === owner);
    });

    it.each([
      VideoStatus.UPLOADING,
      VideoStatus.PROCESSING,
      VideoStatus.FAILED,
    ])('should return a %s video to its owner', async (status) => {
      repository.findOne.mockResolvedValue(videoWith(status));

      const result = await service.findReadableOrFail(owner, 'aBcDeFgHiJk');

      expect(result.isOwner).toBe(true);
    });

    it.each([
      ['an anonymous caller', undefined],
      ['another user', stranger],
    ])('should hide a processing video from %s', async (_label, requester) => {
      repository.findOne.mockResolvedValue(videoWith(VideoStatus.PROCESSING));

      await expect(
        service.findReadableOrFail(requester, 'aBcDeFgHiJk'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });

    it('should raise not found for an unknown video', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(
        service.findReadableOrFail(owner, 'aBcDeFgHiJk'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });

    it('should not even query for a malformed public id', async () => {
      await expect(
        service.findReadableOrFail(owner, 'abc'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
      expect(repository.findOne).not.toHaveBeenCalled();
    });
  });
});
