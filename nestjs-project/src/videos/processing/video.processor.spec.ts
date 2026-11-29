import { Test } from '@nestjs/testing';
import { Job, UnrecoverableError } from 'bullmq';
import { VideoProcessor } from './video.processor';
import { VideoProcessingService } from './video-processing.service';
import { VideoReaperService } from './video-reaper.service';

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'video-1',
    name: 'process-video',
    data: { videoId: 'video-1' },
    opts: { attempts: 3 },
    attemptsMade: 1,
    ...overrides,
  } as unknown as Job;
}

describe('VideoProcessor', () => {
  let processor: VideoProcessor;
  const processing = { process: jest.fn(), markFailed: jest.fn() };
  const reaper = { run: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        VideoProcessor,
        { provide: VideoProcessingService, useValue: processing },
        { provide: VideoReaperService, useValue: reaper },
      ],
    }).compile();
    processor = moduleRef.get(VideoProcessor);
  });

  describe('process', () => {
    it('should dispatch process-video jobs to the processing service', async () => {
      await processor.process(makeJob());

      expect(processing.process).toHaveBeenCalledWith('video-1');
    });

    it('should dispatch reap-stale-videos jobs to the reaper', async () => {
      await processor.process(makeJob({ name: 'reap-stale-videos' }));

      expect(reaper.run).toHaveBeenCalledTimes(1);
      expect(processing.process).not.toHaveBeenCalled();
    });

    it('should reject unknown job names without retrying', async () => {
      await expect(
        processor.process(makeJob({ name: 'something-else' })),
      ).rejects.toBeInstanceOf(UnrecoverableError);
      expect(processing.process).not.toHaveBeenCalled();
    });
  });

  describe('onFailed', () => {
    it('should mark the video failed on the last attempt', async () => {
      await processor.onFailed(makeJob({ attemptsMade: 3 }), new Error('boom'));

      expect(processing.markFailed).toHaveBeenCalledWith(
        'video-1',
        'RETRIES_EXHAUSTED',
      );
    });

    it('should not touch the video while attempts remain', async () => {
      await processor.onFailed(makeJob({ attemptsMade: 1 }), new Error('boom'));

      expect(processing.markFailed).not.toHaveBeenCalled();
    });

    it('should ignore failures of other job types', async () => {
      await processor.onFailed(
        makeJob({ name: 'reap-stale-videos', attemptsMade: 3 }),
        new Error('boom'),
      );

      expect(processing.markFailed).not.toHaveBeenCalled();
    });

    it('should ignore events without a job', async () => {
      await processor.onFailed(undefined, new Error('boom'));

      expect(processing.markFailed).not.toHaveBeenCalled();
    });
  });
});
