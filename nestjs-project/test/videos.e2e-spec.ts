/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped (any) */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import { TestingModule, Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { VIDEO_QUEUE } from '../src/queue/queue.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  createTestUser,
  E2eContext,
  TestUser,
} from '../src/test/e2e-helpers';
import {
  createLargeTestVideo,
  createTempDir,
} from '../src/test/media-fixtures';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import { WorkerModule } from '../src/worker.module';

const PART_SIZE = 5 * 1024 * 1024;

/**
 * Whole phase flow with the real Postgres, Redis and storage of the Compose
 * stack: browser-style multipart upload straight to the storage, queue, the
 * worker (booted in-process), then streaming/download/thumbnail.
 */
describe('Videos — upload to playback (e2e)', () => {
  let ctx: E2eContext;
  let worker: TestingModule;
  let queue: Queue;
  let owner: TestUser;
  let other: TestUser;
  let tempDir: string;
  let fixture: Buffer;
  const originalPartSize = process.env.VIDEO_PART_SIZE_BYTES;

  beforeAll(async () => {
    // The smallest part size S3 accepts, so a small file still needs 2 parts.
    process.env.VIDEO_PART_SIZE_BYTES = String(PART_SIZE);
    ctx = await createE2eApp();
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
    queue = ctx.app.get<Queue>(getQueueToken(VIDEO_QUEUE));

    tempDir = await createTempDir();
    const file = await createLargeTestVideo(join(tempDir, 'large.mp4'));
    fixture = await readFile(file);
  }, 120000);

  afterAll(async () => {
    process.env.VIDEO_PART_SIZE_BYTES = originalPartSize;
    await worker.close();
    await queue.obliterate({ force: true });
    await ctx.app.close();
    await rm(tempDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(ctx.dataSource);
    owner = await createTestUser(ctx, 'owner@example.com');
    other = await createTestUser(ctx, 'other@example.com');
  });

  const server = () => ctx.app.getHttpServer();
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function waitUntilProcessed(publicId: string) {
    const deadline = Date.now() + 60000;
    for (;;) {
      const response = await request(server())
        .get(`/videos/${publicId}`)
        .set(auth(owner.token));
      if (response.body.status !== 'processing' || Date.now() > deadline) {
        return response.body;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  it('should take a video from multipart upload to streaming, download and thumbnail', async () => {
    expect(fixture.length).toBeGreaterThan(PART_SIZE);

    // 1. Pre-register the draft.
    const init = await request(server())
      .post('/videos/uploads')
      .set(auth(owner.token))
      .send({
        filename: 'minha aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: fixture.length,
      });
    expect(init.status).toBe(201);
    expect(init.body.status).toBe('uploading');
    expect(init.body.total_parts).toBe(Math.ceil(fixture.length / PART_SIZE));
    expect(init.body.total_parts).toBeGreaterThanOrEqual(2);
    const publicId = init.body.public_id as string;

    // 2. The browser uploads each part straight to the storage.
    const presigned = await request(server())
      .post(`/videos/${publicId}/upload/parts`)
      .set(auth(owner.token))
      .send({
        part_numbers: Array.from(
          { length: init.body.total_parts },
          (_, index) => index + 1,
        ),
      });
    expect(presigned.status).toBe(200);
    const parts: { part_number: number; etag: string }[] = [];
    for (const part of presigned.body.parts) {
      const start = (part.part_number - 1) * PART_SIZE;
      const put = await fetch(part.url, {
        method: 'PUT',
        body: Buffer.from(fixture.subarray(start, start + PART_SIZE)),
      });
      expect(put.status).toBe(200);
      parts.push({
        part_number: part.part_number,
        etag: put.headers.get('etag') as string,
      });
    }
    const resumed = await request(server())
      .get(`/videos/${publicId}/upload/parts`)
      .set(auth(owner.token));
    expect(resumed.body.parts).toHaveLength(parts.length);

    // 3. Completion is verified by the server and the job is queued.
    const completed = await request(server())
      .post(`/videos/${publicId}/upload/complete`)
      .set(auth(owner.token))
      .send({ parts });
    expect(completed.status).toBe(202);
    expect(completed.body.status).toBe('processing');

    // 4. The worker processes it.
    const processed = await waitUntilProcessed(publicId);
    expect(processed.status).toBe('ready');

    // 5. Anyone can read the ready video through its unique URL id.
    const detail = await request(server()).get(`/videos/${publicId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.duration_seconds).toBeGreaterThan(7);
    expect(detail.body.width).toBe(1280);
    expect(detail.body.height).toBe(720);
    expect(detail.body.size_bytes).toBe(fixture.length);

    // 6. Streaming reads ranges instead of the whole file.
    const stream = await request(server()).get(`/videos/${publicId}/stream`);
    expect(stream.status).toBe(200);
    const ranged = await fetch(stream.body.url, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(ranged.status).toBe(206);
    expect((await ranged.arrayBuffer()).byteLength).toBe(1024);

    // 7. Download forces an attachment with the original name.
    const download = await request(server()).get(
      `/videos/${publicId}/download`,
    );
    const file = await fetch(download.body.url, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(file.headers.get('content-disposition')).toContain('attachment');
    expect(file.headers.get('content-disposition')).toContain('minha aula.mp4');

    // 8. The generated thumbnail is a JPEG.
    const thumbnail = await request(server()).get(
      `/videos/${publicId}/thumbnail`,
    );
    const image = await fetch(thumbnail.body.url);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
    expect((await image.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }, 180000);

  it('should apply the 10 GiB limit to the declared size only', async () => {
    const accepted = await request(server())
      .post('/videos/uploads')
      .set(auth(owner.token))
      .send({
        filename: 'grande.mkv',
        mime_type: 'video/x-matroska',
        size_bytes: 10737418240,
      });
    const rejected = await request(server())
      .post('/videos/uploads')
      .set(auth(owner.token))
      .send({
        filename: 'grande.mkv',
        mime_type: 'video/x-matroska',
        size_bytes: 10737418241,
      });

    expect(accepted.status).toBe(201);
    expect(rejected.status).toBe(413);
    expect(rejected.body.error).toBe('FILE_TOO_LARGE');
  });

  describe('access matrix for a video that is still processing', () => {
    let publicId: string;

    beforeEach(async () => {
      publicId = 'processing1';
      await ctx.dataSource.getRepository(Video).save({
        public_id: publicId,
        channel_id: owner.channelId,
        title: 'Em processamento',
        original_filename: 'a.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1000,
        storage_key: 'videos/x/original.mp4',
        status: VideoStatus.PROCESSING,
      });
    });

    it('should hide it from visitors and other users but show it to the owner', async () => {
      const anonymous = await request(server()).get(`/videos/${publicId}`);
      const stranger = await request(server())
        .get(`/videos/${publicId}`)
        .set(auth(other.token));
      const asOwner = await request(server())
        .get(`/videos/${publicId}`)
        .set(auth(owner.token));
      const ownerStream = await request(server())
        .get(`/videos/${publicId}/stream`)
        .set(auth(owner.token));

      expect(anonymous.status).toBe(404);
      expect(stranger.status).toBe(404);
      expect(asOwner.status).toBe(200);
      expect(ownerStream.status).toBe(409);
    });

    it('should require authentication on every write route', async () => {
      const calls = [
        () => request(server()).post('/videos/uploads').send({}),
        () =>
          request(server())
            .post(`/videos/${publicId}/upload/parts`)
            .send({ part_numbers: [1] }),
        () => request(server()).get(`/videos/${publicId}/upload/parts`),
        () =>
          request(server())
            .post(`/videos/${publicId}/upload/complete`)
            .send({ parts: [] }),
        () => request(server()).delete(`/videos/${publicId}/upload`),
      ];

      const statuses: number[] = [];
      for (const call of calls) {
        statuses.push((await call()).status);
      }

      expect(statuses).toEqual([401, 401, 401, 401, 401]);
    });
  });
});
