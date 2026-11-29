import { Test } from '@nestjs/testing';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { VideoStatus } from './entities/video.entity';
import { VideoDeliveryService } from './video-delivery.service';
import { VideosService } from './videos.service';

describe('VideoDeliveryService', () => {
  let service: VideoDeliveryService;
  const videos = { findReadableOrFail: jest.fn() };
  const storage = { presignGet: jest.fn() };
  const requester = { sub: 'user-1', email: 'u@example.com' };
  const readyVideo = {
    status: VideoStatus.READY,
    storage_key: 'videos/v1/original.mp4',
    thumbnail_key: 'videos/v1/thumbnail.jpg',
    original_filename: 'aula 1.mp4',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    storage.presignGet.mockResolvedValue('https://storage/signed');
    videos.findReadableOrFail.mockResolvedValue({
      video: readyVideo,
      isOwner: false,
    });
    const moduleRef = await Test.createTestingModule({
      providers: [
        VideoDeliveryService,
        { provide: VideosService, useValue: videos },
        { provide: StorageService, useValue: storage },
        { provide: videoConfig.KEY, useValue: { urlTtlSeconds: 3600 } },
      ],
    }).compile();
    service = moduleRef.get(VideoDeliveryService);
  });

  it('should sign the original object for streaming', async () => {
    const result = await service.getStreamUrl(undefined, 'aBcDeFgHiJk');

    expect(result).toEqual({ url: 'https://storage/signed', expires_in: 3600 });
    expect(storage.presignGet).toHaveBeenCalledWith('videos/v1/original.mp4');
  });

  it('should sign the original object as an attachment for download', async () => {
    await service.getDownloadUrl(undefined, 'aBcDeFgHiJk');

    const [key, options] = storage.presignGet.mock.calls[0] as [
      string,
      { contentDisposition: string },
    ];
    expect(key).toBe('videos/v1/original.mp4');
    expect(options.contentDisposition).toContain(
      'attachment; filename="aula 1.mp4"',
    );
  });

  it('should sign the thumbnail object for the thumbnail URL', async () => {
    await service.getThumbnailUrl(undefined, 'aBcDeFgHiJk');

    expect(storage.presignGet).toHaveBeenCalledWith('videos/v1/thumbnail.jpg');
  });

  it.each(['getStreamUrl', 'getDownloadUrl', 'getThumbnailUrl'] as const)(
    '%s should answer VIDEO_NOT_READY to the owner of a processing video',
    async (method) => {
      videos.findReadableOrFail.mockResolvedValue({
        video: { ...readyVideo, status: VideoStatus.PROCESSING },
        isOwner: true,
      });

      await expect(
        service[method](requester, 'aBcDeFgHiJk'),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_READY' });
      expect(storage.presignGet).not.toHaveBeenCalled();
    },
  );

  it('should propagate the not-found error of a hidden video', async () => {
    videos.findReadableOrFail.mockRejectedValue(
      Object.assign(new Error('nf'), { errorCode: 'VIDEO_NOT_FOUND' }),
    );

    await expect(
      service.getStreamUrl(undefined, 'aBcDeFgHiJk'),
    ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
  });
});
