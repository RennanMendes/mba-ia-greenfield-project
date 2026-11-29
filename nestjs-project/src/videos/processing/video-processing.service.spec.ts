import { writeFile } from 'node:fs/promises';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UnrecoverableError } from 'bullmq';
import { MediaError } from '../../media/media.errors';
import { MediaProbeService } from '../../media/media-probe.service';
import { ThumbnailService } from '../../media/thumbnail.service';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingService } from './video-processing.service';

const info = {
  durationSeconds: 10,
  width: 320,
  height: 240,
  formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
  videoCodec: 'h264',
  audioCodec: 'aac',
  bitRate: 1000,
  frameRate: 10,
};

describe('VideoProcessingService', () => {
  let service: VideoProcessingService;
  const repository = { findOne: jest.fn(), update: jest.fn() };
  const storage = {
    headObject: jest.fn(),
    presignGetInternal: jest.fn(),
    downloadToFile: jest.fn(),
    putObject: jest.fn(),
  };
  const probe = { probe: jest.fn() };
  const thumbnails = { extractFrame: jest.fn() };
  const processing = {
    id: 'video-1',
    status: VideoStatus.PROCESSING,
    storage_key: 'videos/video-1/original.mp4',
    size_bytes: 1000,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    repository.findOne.mockResolvedValue({ ...processing });
    storage.headObject.mockResolvedValue({ size: 1000 });
    storage.presignGetInternal.mockResolvedValue('http://storage/signed');
    probe.probe.mockResolvedValue(info);
    thumbnails.extractFrame.mockImplementation(
      async (_input: string, _duration: number, output: string) => {
        await writeFile(output, 'jpeg-bytes');
      },
    );
    const moduleRef = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: StorageService, useValue: storage },
        { provide: MediaProbeService, useValue: probe },
        { provide: ThumbnailService, useValue: thumbnails },
      ],
    }).compile();
    service = moduleRef.get(VideoProcessingService);
  });

  describe('process', () => {
    it('should store metadata and thumbnail and mark the video ready', async () => {
      await service.process('video-1');

      expect(storage.putObject).toHaveBeenCalledWith(
        'videos/video-1/thumbnail.jpg',
        expect.any(Buffer),
        'image/jpeg',
      );
      expect(repository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: VideoStatus.PROCESSING },
        expect.objectContaining({
          status: VideoStatus.READY,
          duration_seconds: 10,
          width: 320,
          height: 240,
          thumbnail_key: 'videos/video-1/thumbnail.jpg',
          failure_reason: null,
        }),
      );
    });

    it.each([VideoStatus.READY, VideoStatus.FAILED, VideoStatus.UPLOADING])(
      'should skip a video in status %s',
      async (status) => {
        repository.findOne.mockResolvedValue({ ...processing, status });

        await service.process('video-1');

        expect(storage.headObject).not.toHaveBeenCalled();
        expect(repository.update).not.toHaveBeenCalled();
      },
    );

    it('should skip a video that does not exist', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(service.process('missing')).resolves.toBeUndefined();
    });

    it('should fail permanently on a stored size mismatch', async () => {
      storage.headObject.mockResolvedValue({ size: 5 });

      await expect(service.process('video-1')).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(repository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: VideoStatus.PROCESSING },
        { status: VideoStatus.FAILED, failure_reason: 'SIZE_MISMATCH' },
      );
    });

    it('should fall back to a local download when the remote probe fails', async () => {
      probe.probe
        .mockRejectedValueOnce(new MediaError('PROBE_FAILED', 'remote'))
        .mockResolvedValueOnce(info);

      await service.process('video-1');

      expect(storage.downloadToFile).toHaveBeenCalledTimes(1);
      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ status: VideoStatus.READY }),
      );
    });

    it('should fail permanently when the probe fails even locally', async () => {
      probe.probe.mockRejectedValue(new MediaError('PROBE_FAILED', 'corrupt'));

      await expect(service.process('video-1')).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          status: VideoStatus.FAILED,
          failure_reason: 'PROBE_FAILED',
        }),
      );
    });

    it('should fail permanently for a file without a video stream', async () => {
      probe.probe.mockRejectedValue(new MediaError('NO_VIDEO_STREAM', 'audio'));

      await expect(service.process('video-1')).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(storage.downloadToFile).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ failure_reason: 'NO_VIDEO_STREAM' }),
      );
    });

    it('should fail permanently for an unsupported container', async () => {
      probe.probe.mockResolvedValue({ ...info, formatName: 'avi' });

      await expect(service.process('video-1')).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
      expect(repository.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ failure_reason: 'UNSUPPORTED_CONTAINER' }),
      );
    });

    it('should rethrow transient storage errors without changing the status', async () => {
      storage.headObject.mockRejectedValue(new Error('storage unavailable'));

      await expect(service.process('video-1')).rejects.toThrow(
        'storage unavailable',
      );
      expect(repository.update).not.toHaveBeenCalled();
    });
  });

  describe('markFailed', () => {
    it('should only update videos that are still processing', async () => {
      await service.markFailed('video-1', 'RETRIES_EXHAUSTED');

      expect(repository.update).toHaveBeenCalledWith(
        { id: 'video-1', status: VideoStatus.PROCESSING },
        { status: VideoStatus.FAILED, failure_reason: 'RETRIES_EXHAUSTED' },
      );
    });
  });
});
