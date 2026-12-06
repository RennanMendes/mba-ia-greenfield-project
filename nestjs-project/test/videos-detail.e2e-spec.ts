/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest response bodies are untyped (any) */
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  createTestUser,
  E2eContext,
  TestUser,
} from '../src/test/e2e-helpers';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';

describe('GET /videos/:publicId (e2e)', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  let other: TestUser;
  const ids = {
    ready: 'readyVideo01',
    processing: 'processing1',
    failed: 'failedVideo1',
    uploading: 'uploading01',
  };

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createTestUser(ctx, 'owner@example.com');
    other = await createTestUser(ctx, 'other@example.com');
    const repository = ctx.dataSource.getRepository(Video);
    const base = {
      channel_id: owner.channelId,
      title: 'Aula 1',
      original_filename: 'aula.mp4',
      mime_type: 'video/mp4',
      size_bytes: 1000,
      storage_key: 'videos/x/original.mp4',
    };
    await repository.save([
      {
        ...base,
        public_id: ids.ready.slice(0, 11),
        status: VideoStatus.READY,
        duration_seconds: 12.5,
        width: 1920,
        height: 1080,
      },
      {
        ...base,
        public_id: ids.processing.slice(0, 11),
        status: VideoStatus.PROCESSING,
      },
      {
        ...base,
        public_id: ids.failed.slice(0, 11),
        status: VideoStatus.FAILED,
        failure_reason: 'PROBE_FAILED',
      },
      {
        ...base,
        public_id: ids.uploading.slice(0, 11),
        status: VideoStatus.UPLOADING,
      },
    ]);
  });

  const get = (key: keyof typeof ids, token?: string) => {
    const req = request(ctx.app.getHttpServer()).get(
      `/videos/${ids[key].slice(0, 11)}`,
    );
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  describe('ready-video-is-public', () => {
    it('should return the ready video to an anonymous caller', async () => {
      const response = await get('ready');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        public_id: ids.ready.slice(0, 11),
        title: 'Aula 1',
        status: 'ready',
        duration_seconds: 12.5,
        width: 1920,
        height: 1080,
        size_bytes: 1000,
        mime_type: 'video/mp4',
        channel: { nickname: 'owner', name: 'owner' },
      });
      expect(response.body.created_at).toEqual(expect.any(String));
    });
  });

  describe('non-ready-video-hidden-from-anonymous', () => {
    it('should answer 404 for a processing video', async () => {
      const response = await get('processing');

      expect(response.status).toBe(404);
      expect(response.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });

  describe('owner-sees-any-status', () => {
    it('should show the owner a processing video', async () => {
      const response = await get('processing', owner.token);

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('processing');
    });

    it('should expose failure_reason only to the owner of a failed video', async () => {
      const response = await get('failed', owner.token);

      expect(response.status).toBe(200);
      expect(response.body.failure_reason).toBe('PROBE_FAILED');
    });

    it('should return a null failure_reason for a ready video', async () => {
      const response = await get('ready', owner.token);

      expect(response.body.failure_reason).toBeNull();
    });
  });

  describe('non-ready-video-hidden-from-other-user', () => {
    it('should answer 404 to another authenticated user', async () => {
      const response = await get('uploading', other.token);

      expect(response.status).toBe(404);
      expect(response.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });

  describe('expired-token-treated-as-anonymous', () => {
    it('should answer 200 for a ready video with an expired token', async () => {
      const expired = ctx.app
        .get(JwtService)
        .sign(
          { sub: owner.userId, email: 'owner@example.com' },
          { expiresIn: -60 },
        );

      const response = await get('ready', expired);

      expect(response.status).toBe(200);
    });
  });

  describe('malformed-public-id-returns-not-found', () => {
    it('should answer 404 for a malformed identifier', async () => {
      const response = await request(ctx.app.getHttpServer()).get(
        '/videos/abc',
      );

      expect(response.status).toBe(404);
      expect(response.body.error).toBe('VIDEO_NOT_FOUND');
    });
  });
});
