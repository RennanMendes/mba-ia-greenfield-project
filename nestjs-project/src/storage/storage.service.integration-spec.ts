import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

describe('StorageService (integration)', () => {
  let service: StorageService;
  let prefix: string;
  const partSize = 5 * 1024 * 1024;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        StorageModule,
      ],
    }).compile();
    await moduleRef.get(StorageBootstrapService).onApplicationBootstrap();
    service = moduleRef.get(StorageService);
  });

  beforeEach(() => {
    prefix = `test-${randomUUID()}`;
  });

  async function uploadMultipart(key: string): Promise<void> {
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const bodies = [Buffer.alloc(partSize, 1), Buffer.alloc(2048, 2)];
    const parts: { partNumber: number; etag: string }[] = [];
    for (const [index, body] of bodies.entries()) {
      const url = await service.presignUploadPart(key, uploadId, index + 1);
      const response = await fetch(url, { method: 'PUT', body });
      expect(response.status).toBe(200);
      parts.push({
        partNumber: index + 1,
        etag: response.headers.get('etag') as string,
      });
    }
    await service.completeMultipartUpload(key, uploadId, parts);
  }

  it('should complete a multipart upload and report the total size', async () => {
    const key = `${prefix}/original.mp4`;
    await uploadMultipart(key);

    expect(await service.headObject(key)).toEqual({ size: partSize + 2048 });
  });

  it('should list the uploaded parts with size and etag', async () => {
    const key = `${prefix}/original.mp4`;
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');
    const url = await service.presignUploadPart(key, uploadId, 1);
    const response = await fetch(url, {
      method: 'PUT',
      body: Buffer.alloc(partSize, 3),
    });
    const etag = response.headers.get('etag');

    const parts = await service.listParts(key, uploadId);

    expect(parts).toEqual([{ partNumber: 1, size: partSize, etag }]);
    await service.abortMultipartUpload(key, uploadId);
  });

  it('should return null from headObject when the object does not exist', async () => {
    expect(await service.headObject(`${prefix}/missing.mp4`)).toBeNull();
  });

  it('should sign URLs against the configured public endpoint', async () => {
    const url = await service.presignGet(`${prefix}/x.mp4`);

    expect(new URL(url).origin).toBe(
      new URL(process.env.S3_PUBLIC_ENDPOINT as string).origin,
    );
  });

  it('should force the requested disposition on download URLs', async () => {
    const key = `${prefix}/thumb.jpg`;
    await service.putObject(key, Buffer.from('hello'), 'image/jpeg');

    const url = await service.presignGet(key, {
      contentDisposition: 'attachment; filename="aula.mp4"',
    });
    const response = await fetch(url);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment');
  });

  it('should download an object to a local file', async () => {
    const key = `${prefix}/file.txt`;
    await service.putObject(key, Buffer.from('conteudo'), 'text/plain');
    const dir = await mkdtemp(join(tmpdir(), 'storage-'));

    await service.downloadToFile(key, join(dir, 'out.txt'));

    expect((await readFile(join(dir, 'out.txt'))).toString()).toBe('conteudo');
    await rm(dir, { recursive: true });
  });

  it('should serve ranged reads through the internal presigned URL', async () => {
    const key = `${prefix}/range.bin`;
    await service.putObject(
      key,
      Buffer.alloc(500, 7),
      'application/octet-stream',
    );

    const response = await fetch(await service.presignGetInternal(key), {
      headers: { Range: 'bytes=0-99' },
    });

    expect(response.status).toBe(206);
  });

  it('should abort a multipart upload', async () => {
    const key = `${prefix}/aborted.mp4`;
    const uploadId = await service.createMultipartUpload(key, 'video/mp4');

    await service.abortMultipartUpload(key, uploadId);

    await expect(service.listParts(key, uploadId)).rejects.toBeDefined();
  });
});
