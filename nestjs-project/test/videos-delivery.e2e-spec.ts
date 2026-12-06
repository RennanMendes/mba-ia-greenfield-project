/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped (any) */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  createTestUser,
  E2eContext,
  TestUser,
} from '../src/test/e2e-helpers';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';

describe('Video delivery URLs (e2e)', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  const readyId = 'deliveryRdy';
  const processingId = 'deliveryPrc';
  const content = Buffer.alloc(4096, 9);

  beforeAll(async () => {
    ctx = await createE2eApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(ctx.dataSource);
    owner = await createTestUser(ctx, 'owner@example.com');
    const storage = ctx.app.get(StorageService);
    const id = randomUUID();
    await storage.putObject(`videos/${id}/original.mp4`, content, 'video/mp4');
    await storage.putObject(
      `videos/${id}/thumbnail.jpg`,
      Buffer.from('jpeg-bytes'),
      'image/jpeg',
    );
    const base = {
      channel_id: owner.channelId,
      title: 'Aula 1',
      original_filename: 'aula 1.mp4',
      mime_type: 'video/mp4',
      size_bytes: content.length,
      storage_key: `videos/${id}/original.mp4`,
    };
    await ctx.dataSource.getRepository(Video).save([
      {
        ...base,
        id,
        public_id: readyId,
        status: VideoStatus.READY,
        thumbnail_key: `videos/${id}/thumbnail.jpg`,
      },
      { ...base, public_id: processingId, status: VideoStatus.PROCESSING },
    ]);
  });

  const get = (path: string, token?: string) => {
    const req = request(ctx.app.getHttpServer()).get(path);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const kinds = ['stream', 'download', 'thumbnail'] as const;

  describe('stream-url-supports-range', () => {
    it('should return a URL that serves a 206 for a Range request', async () => {
      const response = await get(`/videos/${readyId}/stream`);

      expect(response.status).toBe(200);
      expect(response.body.expires_in).toBe(3600);
      const ranged = await fetch(response.body.url, {
        headers: { Range: 'bytes=0-1023' },
      });
      expect(ranged.status).toBe(206);
      expect((await ranged.arrayBuffer()).byteLength).toBe(1024);
    });
  });

  describe('download-url-forces-attachment', () => {
    it('should return a URL with Content-Disposition attachment and the original name', async () => {
      const response = await get(`/videos/${readyId}/download`);

      expect(response.status).toBe(200);
      const file = await fetch(response.body.url);
      const disposition = file.headers.get('content-disposition');
      expect(disposition).toContain('attachment');
      expect(disposition).toContain('aula 1.mp4');
    });
  });

  describe('thumbnail-url-serves-jpeg', () => {
    it('should return a URL that serves image/jpeg', async () => {
      const response = await get(`/videos/${readyId}/thumbnail`);

      expect(response.status).toBe(200);
      const file = await fetch(response.body.url);
      expect(file.headers.get('content-type')).toBe('image/jpeg');
    });
  });

  describe('non-ready-video-hidden-from-anonymous', () => {
    it.each(kinds)(
      'should answer 404 for %s of a processing video',
      async (kind) => {
        const response = await get(`/videos/${processingId}/${kind}`);

        expect(response.status).toBe(404);
        expect(response.body.error).toBe('VIDEO_NOT_FOUND');
      },
    );
  });

  describe('owner-gets-not-ready-conflict', () => {
    it.each(kinds)(
      'should answer 409 for %s of a processing video',
      async (kind) => {
        const response = await get(
          `/videos/${processingId}/${kind}`,
          owner.token,
        );

        expect(response.status).toBe(409);
        expect(response.body.error).toBe('VIDEO_NOT_READY');
      },
    );
  });

  describe('unknown-public-id-returns-not-found', () => {
    it.each(kinds)(
      'should answer 404 for %s of an unknown video',
      async (kind) => {
        const response = await get(`/videos/zzzzzzzzzzz/${kind}`);

        expect(response.status).toBe(404);
        expect(response.body.error).toBe('VIDEO_NOT_FOUND');
      },
    );
  });
});
