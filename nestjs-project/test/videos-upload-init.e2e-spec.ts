/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- supertest response bodies are untyped (any) */
import request from 'supertest';
import {
  createE2eApp,
  createTestUser,
  E2eContext,
  TestUser,
} from '../src/test/e2e-helpers';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';

describe('POST /videos/uploads (e2e)', () => {
  let ctx: E2eContext;
  let owner: TestUser;

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createTestUser(ctx, 'owner@example.com');
  });

  const init = (body: Record<string, unknown>, token = owner.token) =>
    request(ctx.app.getHttpServer())
      .post('/videos/uploads')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  describe('init-valid-declaration-creates-draft', () => {
    it('should create the draft and return the part plan', async () => {
      const response = await init({
        filename: 'aula 1.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1048576,
      });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        title: 'aula 1',
        status: 'uploading',
        part_size_bytes: 67108864,
        total_parts: 1,
      });
      expect(response.body.public_id).toHaveLength(11);
      const video = await ctx.dataSource
        .getRepository(Video)
        .findOneByOrFail({ public_id: response.body.public_id });
      expect(video.status).toBe('uploading');
      expect(video.upload_id).toBeTruthy();
      expect(video.channel_id).toBe(owner.channelId);
    });
  });

  describe('init-at-size-limit-returns-160-parts', () => {
    it('should accept exactly 10 GiB and plan 160 parts', async () => {
      const response = await init({
        filename: 'grande.mkv',
        mime_type: 'video/x-matroska',
        size_bytes: 10737418240,
      });

      expect(response.status).toBe(201);
      expect(response.body.total_parts).toBe(160);
    });
  });

  describe('init-above-limit-rejected', () => {
    it('should reject sizes above 10 GiB with 413', async () => {
      const response = await init({
        filename: 'grande.mp4',
        mime_type: 'video/mp4',
        size_bytes: 10737418241,
      });

      expect(response.status).toBe(413);
      expect(response.body.error).toBe('FILE_TOO_LARGE');
      expect(await ctx.dataSource.getRepository(Video).count()).toBe(0);
    });
  });

  describe('init-unsupported-type-rejected', () => {
    it('should reject an unsupported type with 415', async () => {
      const response = await init({
        filename: 'a.avi',
        mime_type: 'video/avi',
        size_bytes: 1000,
      });

      expect(response.status).toBe(415);
      expect(response.body.error).toBe('UNSUPPORTED_VIDEO_TYPE');
    });

    it('should reject a mime type that does not match the extension', async () => {
      const response = await init({
        filename: 'a.mp4',
        mime_type: 'video/webm',
        size_bytes: 1000,
      });

      expect(response.status).toBe(415);
      expect(response.body.error).toBe('UNSUPPORTED_VIDEO_TYPE');
    });
  });

  describe('init-title-too-long-rejected', () => {
    it('should reject a title above 100 characters with 400', async () => {
      const response = await init({
        filename: 'a.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1000,
        title: 'x'.repeat(101),
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('VALIDATION_ERROR');
    });
  });

  describe('init-requires-authentication', () => {
    it('should reject a request without a token with 401', async () => {
      const response = await request(ctx.app.getHttpServer())
        .post('/videos/uploads')
        .send({
          filename: 'a.mp4',
          mime_type: 'video/mp4',
          size_bytes: 1000,
        });

      expect(response.status).toBe(401);
    });
  });
});
