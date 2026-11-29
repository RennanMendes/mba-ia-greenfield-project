import { stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createTempDir,
  createTestVideo,
  readImageSize,
} from '../test/media-fixtures';
import { ThumbnailService } from './thumbnail.service';

describe('ThumbnailService (integration, real ffmpeg)', () => {
  const service = new ThumbnailService();
  let dir: string;

  beforeAll(async () => {
    dir = await createTempDir();
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should produce a 1280x720 JPEG from a 10 s video', async () => {
    const video = await createTestVideo(join(dir, 'video.mp4'), 10);
    const output = join(dir, 'thumb.jpg');

    await service.extractFrame(video, 10, output);

    expect((await stat(output)).size).toBeGreaterThan(0);
    expect(await readImageSize(output)).toEqual({ width: 1280, height: 720 });
  });

  it('should fail with THUMBNAIL_FAILED when the input is unreadable', async () => {
    await expect(
      service.extractFrame(join(dir, 'missing.mp4'), 10, join(dir, 'x.jpg')),
    ).rejects.toMatchObject({ code: 'THUMBNAIL_FAILED' });
  });
});
