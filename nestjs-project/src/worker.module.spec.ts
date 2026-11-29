import { Test } from '@nestjs/testing';
import { VideoProcessor } from './videos/processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  it('should compile with config, database, queue and the video processor', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(moduleRef.get(VideoProcessor)).toBeDefined();
    await moduleRef.close();
  }, 30000);
});
