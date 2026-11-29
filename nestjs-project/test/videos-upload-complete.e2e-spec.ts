/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped (any) */
import { getQueueToken } from '@nestjs/bullmq';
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
import { Video, VideoStatus } from '../src/videos/entities/video.entity';

describe('Video upload completion (e2e)', () => {
  let ctx: E2eContext;
  let queue: Queue;
  let owner: TestUser;
  let other: TestUser;
  let publicId: string;
  let etag: string;

  beforeAll(async () => {
    ctx = await createE2eApp();
    queue = ctx.app.get<Queue>(getQueueToken(VIDEO_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await ctx.app.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(ctx.dataSource);
    owner = await createTestUser(ctx, 'owner@example.com');
    other = await createTestUser(ctx, 'other@example.com');
    const server = ctx.app.getHttpServer();
    const init = await request(server)
      .post('/videos/uploads')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: 2048,
      });
    publicId = init.body.public_id;
    const presigned = await request(server)
      .post(`/videos/${publicId}/upload/parts`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ part_numbers: [1] });
    const put = await fetch(presigned.body.parts[0].url, {
      method: 'PUT',
      body: Buffer.alloc(2048, 1),
    });
    etag = put.headers.get('etag') as string;
  });

  const complete = (
    body: unknown,
    token: string = owner.token,
    id: string = publicId,
  ) =>
    request(ctx.app.getHttpServer())
      .post(`/videos/${id}/upload/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);
  const abort = (token: string = owner.token, id: string = publicId) =>
    request(ctx.app.getHttpServer())
      .delete(`/videos/${id}/upload`)
      .set('Authorization', `Bearer ${token}`);
  const validBody = () => ({ parts: [{ part_number: 1, etag }] });

  describe('complete-moves-to-processing-and-enqueues', () => {
    it('should answer 202, mark processing and enqueue the job', async () => {
      const response = await complete(validBody());

      expect(response.status).toBe(202);
      expect(response.body).toEqual({
        public_id: publicId,
        status: 'processing',
      });
      const video = await ctx.dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: publicId });
      expect(video.processing_started_at).toBeInstanceOf(Date);
      expect(video.upload_id).toBeNull();
      expect((await queue.getJob(video.id))?.data).toEqual({
        videoId: video.id,
      });
    });
  });

  describe('complete-with-missing-or-wrong-parts-rejected', () => {
    it('should answer 422 for a wrong ETag and keep the video uploading', async () => {
      const response = await complete({
        parts: [{ part_number: 1, etag: 'wrong' }],
      });

      expect(response.status).toBe(422);
      expect(response.body.error).toBe('UPLOAD_INCOMPLETE');
      const video = await ctx.dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: publicId });
      expect(video.status).toBe(VideoStatus.UPLOADING);
    });

    it('should answer 422 when a planned part was never uploaded', async () => {
      await ctx.dataSource
        .getRepository(Video)
        .update({ public_id: publicId }, { size_bytes: 100 * 1048576 });

      const response = await complete(validBody());

      expect(response.status).toBe(422);
      expect(response.body.error).toBe('UPLOAD_INCOMPLETE');
    });
  });

  describe('concurrent-complete-single-winner', () => {
    it('should accept one completion and conflict the other', async () => {
      const [first, second] = await Promise.all([
        complete(validBody()),
        complete(validBody()),
      ]);

      expect([first.status, second.status].sort()).toEqual([202, 409]);
      const loser = first.status === 409 ? first : second;
      expect(loser.body.error).toBe('INVALID_VIDEO_STATE');
      expect(await queue.getJobCounts('waiting')).toEqual({ waiting: 1 });
    });
  });

  describe('complete-on-processing-video-rejected', () => {
    it('should answer 409 on a second completion', async () => {
      await complete(validBody());

      const response = await complete(validBody());

      expect(response.status).toBe(409);
      expect(response.body.error).toBe('INVALID_VIDEO_STATE');
    });
  });

  describe('abort-discards-draft', () => {
    it('should answer 204 and remove the draft', async () => {
      const response = await abort();

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(
        await ctx.dataSource
          .getRepository(Video)
          .countBy({ public_id: publicId }),
      ).toBe(0);
    });
  });

  describe('upload-lifecycle-hides-video-from-non-owner', () => {
    it('should answer 404 to another user and for an unknown id', async () => {
      const responses = [
        await complete(validBody(), other.token),
        await abort(other.token),
        await complete(validBody(), owner.token, 'zzzzzzzzzzz'),
      ];

      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(response.body.error).toBe('VIDEO_NOT_FOUND');
      }
    });
  });

  describe('upload-lifecycle-requires-authentication', () => {
    it('should answer 401 without a token', async () => {
      const server = ctx.app.getHttpServer();

      const completed = await request(server)
        .post(`/videos/${publicId}/upload/complete`)
        .send(validBody());
      const aborted = await request(server).delete(
        `/videos/${publicId}/upload`,
      );

      expect(completed.status).toBe(401);
      expect(aborted.status).toBe(401);
    });
  });
});
