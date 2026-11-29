import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createTempDir,
  createTestAudio,
  createTestVideo,
} from '../test/media-fixtures';
import { MediaProbeService } from './media-probe.service';
import { runProcess } from './process-runner';

describe('MediaProbeService (integration, real ffprobe)', () => {
  const service = new MediaProbeService();
  let dir: string;

  beforeAll(async () => {
    dir = await createTempDir();
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should read duration, dimensions, codecs and container', async () => {
    const file = await createTestVideo(join(dir, 'video.mp4'), 10);

    const info = await service.probe(file);

    expect(info.durationSeconds).toBeGreaterThan(9);
    expect(info.durationSeconds).toBeLessThan(11);
    expect(info.width).toBe(320);
    expect(info.height).toBe(240);
    expect(info.videoCodec).toBe('h264');
    expect(info.audioCodec).toBe('aac');
    expect(info.formatName).toContain('mp4');
    expect(info.frameRate).toBe(10);
  });

  it('should fail with PROBE_FAILED for a file that is not media', async () => {
    const file = join(dir, 'notes.txt');
    await writeFile(file, 'this is not a video');

    await expect(service.probe(file)).rejects.toMatchObject({
      code: 'PROBE_FAILED',
    });
  });

  it('should fail with NO_VIDEO_STREAM for an audio-only file', async () => {
    const file = await createTestAudio(join(dir, 'audio.m4a'));

    await expect(service.probe(file)).rejects.toMatchObject({
      code: 'NO_VIDEO_STREAM',
    });
  });

  it('should fail with PROBE_FAILED when the input does not exist', async () => {
    await expect(service.probe(join(dir, 'missing.mp4'))).rejects.toMatchObject(
      { code: 'PROBE_FAILED' },
    );
  });

  it('should read an accepted container other than mp4 (mkv)', async () => {
    const mp4 = await createTestVideo(join(dir, 'source.mp4'), 2);
    const mkv = join(dir, 'remuxed.mkv');
    await runProcess('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-i',
      mp4,
      '-c',
      'copy',
      mkv,
    ]);

    const info = await service.probe(mkv);

    expect(info.formatName).toContain('matroska');
    expect(info.videoCodec).toBe('h264');
  });

  describe('hostile playlist disguised as a video', () => {
    let server: Server;
    let requests: string[];
    let baseUrl: string;

    beforeAll(async () => {
      requests = [];
      server = createServer((request, response) => {
        requests.push(request.url ?? '');
        response.statusCode = 404;
        response.end();
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise((resolve) => server.close(resolve));
    });

    it('should not follow the URLs of an HLS playlist named .mp4', async () => {
      const playlist = join(dir, 'evil.mp4');
      await writeFile(
        playlist,
        `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:10
#EXTINF:10,
${baseUrl}/internal-secret.ts
#EXT-X-ENDLIST
`,
      );

      await expect(service.probe(playlist)).rejects.toMatchObject({
        code: 'PROBE_FAILED',
      });
      expect(requests).toEqual([]);
    });
  });
});
