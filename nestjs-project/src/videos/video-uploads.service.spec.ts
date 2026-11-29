import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  FileTooLargeException,
  UnsupportedVideoTypeException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { VideoQueueProducer } from '../queue/video-queue.producer';
import { StorageService } from '../storage/storage.service';
import { VideosService } from './videos.service';
import { Video } from './entities/video.entity';
import { VideoUploadsService } from './video-uploads.service';

describe('VideoUploadsService', () => {
  let service: VideoUploadsService;
  const repository = {
    create: jest.fn((data: Partial<Video>) => ({ ...data })),
    save: jest.fn((entity: Partial<Video>) => Promise.resolve(entity)),
    delete: jest.fn(),
    manager: {
      transaction: jest.fn((callback: (m: unknown) => unknown) =>
        callback(manager),
      ),
    },
  };
  const manager = { findOne: jest.fn(), update: jest.fn(), delete: jest.fn() };
  const producer = { enqueueProcessing: jest.fn() };
  const channels = { findByUserId: jest.fn() };
  const videos = { findOwnedOrFail: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    presignUploadPart: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    headObject: jest.fn(),
    abortMultipartUpload: jest.fn(),
  };
  const config = {
    maxSizeBytes: 10737418240,
    partSizeBytes: 67108864,
    urlTtlSeconds: 3600,
  };

  const validDto = {
    filename: 'aula 1.mp4',
    mime_type: 'video/mp4',
    size_bytes: 1048576,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    channels.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');
    const moduleRef = await Test.createTestingModule({
      providers: [
        VideoUploadsService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: VideosService, useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: VideoQueueProducer, useValue: producer },
        { provide: StorageService, useValue: storage },
        { provide: videoConfig.KEY, useValue: config },
      ],
    }).compile();
    service = moduleRef.get(VideoUploadsService);
  });

  describe('initUpload', () => {
    it('should create the draft and open the multipart upload', async () => {
      const result = await service.initUpload('user-1', validDto);

      expect(result).toMatchObject({
        title: 'aula 1',
        status: 'uploading',
        part_size_bytes: 67108864,
        total_parts: 1,
      });
      expect(result.public_id).toHaveLength(11);
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original\.mp4$/),
        'video/mp4',
      );
    });

    it('should use the explicit title when provided', async () => {
      const result = await service.initUpload('user-1', {
        ...validDto,
        title: '  Meu vídeo  ',
      });

      expect(result.title).toBe('Meu vídeo');
    });

    it('should truncate a derived title to 100 characters', async () => {
      const result = await service.initUpload('user-1', {
        ...validDto,
        filename: `${'a'.repeat(150)}.mp4`,
      });

      expect(result.title).toHaveLength(100);
    });

    it('should compute 160 parts for a 10 GiB declaration', async () => {
      const result = await service.initUpload('user-1', {
        filename: 'grande.mkv',
        mime_type: 'video/x-matroska',
        size_bytes: 10737418240,
      });

      expect(result.total_parts).toBe(160);
    });

    it('should reject a size above the limit', async () => {
      await expect(
        service.initUpload('user-1', {
          ...validDto,
          size_bytes: 10737418241,
        }),
      ).rejects.toBeInstanceOf(FileTooLargeException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it.each([
      ['video/avi', 'a.avi'],
      ['video/webm', 'a.mp4'],
      ['video/mp4', 'sem-extensao'],
    ])('should reject mime %s with filename %s', async (mime, filename) => {
      await expect(
        service.initUpload('user-1', {
          ...validDto,
          mime_type: mime,
          filename,
        }),
      ).rejects.toBeInstanceOf(UnsupportedVideoTypeException);
    });

    it('should retry with a new public_id when it collides', async () => {
      const collision = Object.assign(
        new QueryFailedError('insert', [], new Error('dup')),
        { code: '23505', detail: 'Key (public_id)=(x) already exists.' },
      );
      repository.save.mockRejectedValueOnce(collision);

      const result = await service.initUpload('user-1', validDto);

      expect(result.public_id).toHaveLength(11);
      expect(repository.save).toHaveBeenCalledTimes(3);
    });

    it('should delete the draft when the multipart cannot be opened', async () => {
      storage.createMultipartUpload.mockRejectedValue(
        new Error('storage down'),
      );

      await expect(service.initUpload('user-1', validDto)).rejects.toThrow(
        'storage down',
      );
      const [criteria] = repository.delete.mock.calls[0] as [{ id: string }];
      expect(typeof criteria.id).toBe('string');
    });
  });

  describe('presignParts', () => {
    const uploadingVideo = {
      storage_key: 'videos/v1/original.mp4',
      upload_id: 'upload-1',
      status: 'uploading',
      size_bytes: 150 * 1024 * 1024,
    };

    beforeEach(() => {
      videos.findOwnedOrFail.mockResolvedValue(uploadingVideo);
      storage.presignUploadPart.mockImplementation(
        (_key: string, _id: string, part: number) =>
          Promise.resolve('https://storage/part-' + part),
      );
    });

    it('should sign one URL per requested part', async () => {
      const result = await service.presignParts('user-1', 'aBcDeFgHiJk', {
        part_numbers: [1, 3],
      });

      expect(result).toEqual({
        parts: [
          { part_number: 1, url: 'https://storage/part-1' },
          { part_number: 3, url: 'https://storage/part-3' },
        ],
        expires_in: 3600,
      });
    });

    it('should reject part numbers above total_parts', async () => {
      await expect(
        service.presignParts('user-1', 'aBcDeFgHiJk', { part_numbers: [4] }),
      ).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
      expect(storage.presignUploadPart).not.toHaveBeenCalled();
    });

    it('should reject a video that is not uploading', async () => {
      videos.findOwnedOrFail.mockResolvedValue({
        ...uploadingVideo,
        status: 'processing',
      });

      await expect(
        service.presignParts('user-1', 'aBcDeFgHiJk', { part_numbers: [1] }),
      ).rejects.toMatchObject({ errorCode: 'INVALID_VIDEO_STATE' });
    });

    it('should propagate the not-found error of a non-owner', async () => {
      videos.findOwnedOrFail.mockRejectedValue(
        Object.assign(new Error('nf'), { errorCode: 'VIDEO_NOT_FOUND' }),
      );

      await expect(
        service.presignParts('user-2', 'aBcDeFgHiJk', { part_numbers: [1] }),
      ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND' });
    });
  });

  describe('listUploadedParts', () => {
    it('should map stored parts to the response shape', async () => {
      videos.findOwnedOrFail.mockResolvedValue({
        storage_key: 'k',
        upload_id: 'u',
        status: 'uploading',
      });
      storage.listParts.mockResolvedValue([
        { partNumber: 1, size: 100, etag: 'e1' },
      ]);

      const result = await service.listUploadedParts('user-1', 'aBcDeFgHiJk');

      expect(result).toEqual({
        parts: [{ part_number: 1, size_bytes: 100, etag: 'e1' }],
      });
    });
  });

  describe('completeUpload', () => {
    const video = {
      id: 'video-1',
      public_id: 'aBcDeFgHiJk',
      storage_key: 'videos/video-1/original.mp4',
      upload_id: 'upload-1',
      status: 'uploading',
      size_bytes: 3000,
    };
    const storedParts = [{ partNumber: 1, size: 3000, etag: '"e1"' }];
    const dto = { parts: [{ part_number: 1, etag: 'e1' }] };

    beforeEach(() => {
      videos.findOwnedOrFail.mockResolvedValue(video);
      manager.findOne.mockResolvedValue({ ...video });
      storage.listParts.mockResolvedValue(storedParts);
      storage.headObject.mockResolvedValue({ size: 3000 });
    });

    it('should complete the multipart, mark processing and enqueue', async () => {
      const result = await service.completeUpload(
        'user-1',
        video.public_id,
        dto,
      );

      expect(result).toEqual({
        public_id: video.public_id,
        status: 'processing',
      });
      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        video.storage_key,
        'upload-1',
        [{ partNumber: 1, etag: '"e1"' }],
      );
      expect(manager.update).toHaveBeenCalledWith(
        Video,
        'video-1',
        expect.objectContaining({ status: 'processing', upload_id: null }),
      );
      expect(producer.enqueueProcessing).toHaveBeenCalledWith('video-1');
    });

    it('should finish a completion whose multipart upload was already completed', async () => {
      storage.listParts.mockRejectedValue(
        Object.assign(new Error('gone'), { name: 'NoSuchUpload' }),
      );

      const result = await service.completeUpload(
        'user-1',
        video.public_id,
        dto,
      );

      expect(result.status).toBe('processing');
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(producer.enqueueProcessing).toHaveBeenCalledWith('video-1');
    });

    it('should still fail when the already-completed object has the wrong size', async () => {
      storage.listParts.mockRejectedValue(
        Object.assign(new Error('gone'), { name: 'NoSuchUpload' }),
      );
      storage.headObject.mockResolvedValue({ size: 1 });

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });
      expect(producer.enqueueProcessing).not.toHaveBeenCalled();
    });

    it('should propagate other storage errors from ListParts', async () => {
      storage.listParts.mockRejectedValue(new Error('storage unavailable'));

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toThrow('storage unavailable');
    });

    it('should reject a reported ETag that differs from the stored one', async () => {
      await expect(
        service.completeUpload('user-1', video.public_id, {
          parts: [{ part_number: 1, etag: 'other' }],
        }),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(producer.enqueueProcessing).not.toHaveBeenCalled();
    });

    it('should reject when fewer parts are stored than planned', async () => {
      manager.findOne.mockResolvedValue({
        ...video,
        size_bytes: 100 * 1048576,
      });
      storage.listParts.mockResolvedValue(storedParts);

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });
    });

    it('should reject when stored sizes do not add up to the declaration', async () => {
      storage.listParts.mockResolvedValue([
        { partNumber: 1, size: 10, etag: '"e1"' },
      ]);

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });
    });

    it('should fail the video and not enqueue on a final size mismatch', async () => {
      storage.headObject.mockResolvedValue({ size: 1 });

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toMatchObject({ errorCode: 'UPLOAD_INCOMPLETE' });
      expect(manager.update).toHaveBeenCalledWith(
        Video,
        'video-1',
        expect.objectContaining({
          status: 'failed',
          failure_reason: 'SIZE_MISMATCH',
        }),
      );
      expect(producer.enqueueProcessing).not.toHaveBeenCalled();
    });

    it('should reject a video that is no longer uploading', async () => {
      manager.findOne.mockResolvedValue({ ...video, status: 'processing' });

      await expect(
        service.completeUpload('user-1', video.public_id, dto),
      ).rejects.toMatchObject({ errorCode: 'INVALID_VIDEO_STATE' });
      expect(storage.listParts).not.toHaveBeenCalled();
    });
  });

  describe('abortUpload', () => {
    const video = {
      id: 'video-1',
      storage_key: 'k',
      upload_id: 'upload-1',
      status: 'uploading',
    };

    it('should abort the multipart and delete the draft', async () => {
      videos.findOwnedOrFail.mockResolvedValue(video);
      manager.findOne.mockResolvedValue(video);

      await service.abortUpload('user-1', 'aBcDeFgHiJk');

      expect(storage.abortMultipartUpload).toHaveBeenCalledWith(
        'k',
        'upload-1',
      );
      expect(manager.delete).toHaveBeenCalledWith(Video, { id: 'video-1' });
    });

    it('should reject aborting a video that is not uploading', async () => {
      videos.findOwnedOrFail.mockResolvedValue(video);
      manager.findOne.mockResolvedValue({ ...video, status: 'ready' });

      await expect(
        service.abortUpload('user-1', 'aBcDeFgHiJk'),
      ).rejects.toMatchObject({ errorCode: 'INVALID_VIDEO_STATE' });
      expect(storage.abortMultipartUpload).not.toHaveBeenCalled();
    });
  });
});
