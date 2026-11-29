import {
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetBucketCorsCommand,
  GetObjectCommand,
  PutBucketCorsCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Spike (SI-03.2 gate, phase-03-videos/TD-01): proves the S3-compatible store
 * supports multipart (> 5 MiB parts), presigned PUT/GET, Range and CORS with an
 * exposed ETag. It talks to the store with the raw AWS SDK on purpose.
 */
describe('Storage spike (S3 compatibility)', () => {
  const endpoint = process.env.S3_ENDPOINT as string;
  const bucket = `spike-${Date.now()}`;
  const key = 'spike/multipart.bin';
  const partSize = 5 * 1024 * 1024 + 1;
  const client = new S3Client({
    endpoint,
    region: process.env.S3_REGION || 'us-east-1',
    forcePathStyle: true,
    // Without this the SDK bakes a CRC32 of an empty body into presigned
    // UploadPart URLs, and the store rejects the real part with BadDigest.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY as string,
      secretAccessKey: process.env.S3_SECRET_KEY as string,
    },
  });
  const part1 = Buffer.alloc(partSize, 1);
  const part2 = Buffer.alloc(1024, 2);
  let presignedGetUrl: string;

  beforeAll(async () => {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  });

  it('completes a multipart upload through presigned PUT URLs', async () => {
    const { UploadId } = await client.send(
      new CreateMultipartUploadCommand({ Bucket: bucket, Key: key }),
    );
    const parts: { PartNumber: number; ETag: string }[] = [];

    for (const [index, body] of [part1, part2].entries()) {
      const partNumber = index + 1;
      const url = await getSignedUrl(
        client,
        new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId,
          PartNumber: partNumber,
        }),
        { expiresIn: 300 },
      );
      const response = await fetch(url, { method: 'PUT', body });
      expect(response.status).toBe(200);
      const etag = response.headers.get('etag');
      expect(etag).toBeTruthy();
      parts.push({ PartNumber: partNumber, ETag: etag as string });
    }

    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket: bucket,
        Key: key,
        UploadId,
        MultipartUpload: { Parts: parts },
      }),
    );

    presignedGetUrl = await getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn: 300 },
    );
  });

  it('serves the whole object through a presigned GET URL', async () => {
    const response = await fetch(presignedGetUrl);
    expect(response.status).toBe(200);
    const body = Buffer.from(await response.arrayBuffer());
    expect(body.length).toBe(partSize + 1024);
  });

  it('answers a Range request with 206 and the requested bytes', async () => {
    const response = await fetch(presignedGetUrl, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(response.status).toBe(206);
    expect(Buffer.from(await response.arrayBuffer()).length).toBe(100);
  });

  it('applies CORS exposing ETag and answers the preflight', async () => {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: ['http://localhost:3001'],
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedHeaders: ['*'],
              ExposeHeaders: ['ETag', 'Accept-Ranges', 'Content-Range'],
            },
          ],
        },
      }),
    );
    const cors = await client.send(
      new GetBucketCorsCommand({ Bucket: bucket }),
    );
    expect(cors.CORSRules?.[0]?.ExposeHeaders).toContain('ETag');

    const preflight = await fetch(`${endpoint}/${bucket}/${key}`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3001',
        'Access-Control-Request-Method': 'PUT',
      },
    });
    expect(preflight.status).toBeLessThan(300);
    expect(
      preflight.headers.get('access-control-expose-headers') ?? '',
    ).toMatch(/etag/i);
  });
});
