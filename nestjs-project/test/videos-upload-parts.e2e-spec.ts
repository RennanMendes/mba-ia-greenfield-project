/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument -- supertest response bodies are untyped (any) */
import request from 'supertest';
import { cleanAllTables } from '../src/test/create-test-data-source';
import {
  createE2eApp,
  createTestUser,
  E2eContext,
  TestUser,
} from '../src/test/e2e-helpers';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';

describe('Video upload parts (e2e)', () => {
  let ctx: E2eContext;
  let owner: TestUser;
  let other: TestUser;
  let publicId: string;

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
    const response = await request(ctx.app.getHttpServer())
      .post('/videos/uploads')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        filename: 'aula.mp4',
        mime_type: 'video/mp4',
        size_bytes: 1048576,
      });
    publicId = response.body.public_id;
  });

  const partsUrl = (id = publicId) => `/videos/${id}/upload/parts`;
  const post = (body: unknown, token: string = owner.token, id = publicId) =>
    request(ctx.app.getHttpServer())
      .post(partsUrl(id))
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);
  const list = (token: string = owner.token, id = publicId) =>
    request(ctx.app.getHttpServer())
      .get(partsUrl(id))
      .set('Authorization', `Bearer ${token}`);

  describe('presign-part-and-list-uploaded', () => {
    it('should presign a part, accept the PUT and list the stored part', async () => {
      const presigned = await post({ part_numbers: [1] });

      expect(presigned.status).toBe(200);
      expect(presigned.body.expires_in).toBe(3600);
      expect(presigned.body.parts).toHaveLength(1);
      expect(presigned.body.parts[0].part_number).toBe(1);

      const put = await fetch(presigned.body.parts[0].url, {
        method: 'PUT',
        body: Buffer.alloc(2048, 1),
      });
      expect(put.headers.get('etag')).toBeTruthy();

      const listed = await list();
      expect(listed.status).toBe(200);
      expect(listed.body.parts).toEqual([
        {
          part_number: 1,
          size_bytes: 2048,
          etag: put.headers.get('etag'),
        },
      ]);
    });
  });

  describe('presign-invalid-part-numbers-rejected', () => {
    it.each([
      ['a number above total_parts', { part_numbers: [2] }],
      ['duplicated numbers', { part_numbers: [1, 1] }],
      ['an empty list', { part_numbers: [] }],
    ])('should reject %s with 400', async (_label, body) => {
      const response = await post(body);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('VALIDATION_ERROR');
    });
  });

  describe('parts-routes-hide-video-from-non-owner', () => {
    it('should answer 404 to another user and for an unknown id', async () => {
      const foreignPost = await post({ part_numbers: [1] }, other.token);
      const foreignList = await list(other.token);
      const unknown = await list(owner.token, 'zzzzzzzzzzz');

      for (const response of [foreignPost, foreignList, unknown]) {
        expect(response.status).toBe(404);
        expect(response.body.error).toBe('VIDEO_NOT_FOUND');
      }
    });
  });

  describe('parts-routes-require-uploading-state', () => {
    it('should answer 409 once the video left the uploading state', async () => {
      await ctx.dataSource
        .getRepository(Video)
        .update({ public_id: publicId }, { status: VideoStatus.PROCESSING });

      const presigned = await post({ part_numbers: [1] });
      const listed = await list();

      for (const response of [presigned, listed]) {
        expect(response.status).toBe(409);
        expect(response.body.error).toBe('INVALID_VIDEO_STATE');
      }
    });
  });

  describe('parts-routes-require-authentication', () => {
    it('should answer 401 without a token', async () => {
      const server = ctx.app.getHttpServer();

      const presigned = await request(server)
        .post(partsUrl())
        .send({ part_numbers: [1] });
      const listed = await request(server).get(partsUrl());

      expect(presigned.status).toBe(401);
      expect(listed.status).toBe(401);
    });
  });
});
