---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"  # 12.x is ESM-only ("type": "module"); the backend is CommonJS
    context7_id: "/nestjs/bull"
    fetched_at: "2026-11-28T19:38:04-03:00"
  "bullmq":
    version: "^6.7.10"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-11-28T19:38:04-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1179.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-11-28T19:38:04-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1179.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-11-28T19:38:04-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-28T19:23:24-03:00"
---

# Library Refs — Phase 03 (Videos)

Versions are the latest on npm at fetch time (none is installed yet in `nestjs-project/package.json`); pin at install time. Context7 docs for `@nestjs/bullmq` come from the `/nestjs/bull` repo.

### @nestjs/bullmq

Used by: TD-04 (queue), TD-05 (worker entrypoint), TD-03 (reaper).

```typescript
// Root registration, async, reading from config (Compose service name as host, e.g. REDIS_HOST=redis)
BullModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    connection: config.get('bullmq.connection'),
  }),
});

// Per-feature queue
BullModule.registerQueue({ name: 'video-processing' });

// Producer: @InjectQueue('video-processing') private readonly queue: Queue

// Consumer (worker side)
@Processor('video-processing', { concurrency: 2 })
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {
    // throwing here fails the attempt; retried per job opts (attempts/backoff)
  }
}
```

Notes:
- `@Processor` class MUST extend `WorkerHost` and implement `process(job, token?)`, else `InvalidProcessorClassError`.
- `WorkerHost.worker` is only available after `onModuleInit` registration (use `onApplicationBootstrap`, not the constructor).
- Worker options (`concurrency`, `limiter`) go as the 2nd arg of `@Processor`.
- `configKey` allows named connection configs.

### bullmq

> bullmq 6 no longer bundles `ioredis`; add `ioredis` as an explicit dependency.

Used by: TD-04 (`jobId = videoId`, 3 attempts + exponential backoff), TD-03 (reaper as repeatable job every 15 min).

```typescript
// Idempotent enqueue: custom jobId (unique per queue; duplicate add is ignored while the job exists)
await queue.add('process', { videoId }, {
  jobId: videoId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 1000 }, // delay = 2^(attempt-1) * delay
});

// Repeatable job (reaper): idempotent upsert, safe to call on every worker boot
await queue.upsertJobScheduler(
  'video-reaper',
  { every: 15 * 60 * 1000 },
  { name: 'reap', opts: { removeOnComplete: true, removeOnFail: 1000 } },
);
```

Notes:
- Custom `jobId` must not contain `:` and must not be digit-only (UUID is fine).
- A job removed from the queue (manually or via `removeOnComplete`/`removeOnFail`) is NOT treated as a duplicate: re-adding with the same `jobId` creates it again. This matters for the reaper's "re-enqueue stuck `processing`" step.
- Without `attempts`, failed jobs are not retried; without `backoff`, retries are immediate.
- Stalled jobs are moved back to waiting and reprocessed.

### @aws-sdk/client-s3

Used by: TD-01/02/03/12/13 (multipart, HeadObject, bucket bootstrap).

```typescript
// Two clients (TD-13): internal endpoint for server operations; public endpoint only for signing
const s3 = new S3Client({
  endpoint: 'http://storage:8333',   // Compose service name
  region: 'us-east-1',
  forcePathStyle: true,              // v3 name (v2: s3ForcePathStyle)
  credentials: { accessKeyId, secretAccessKey },
});

await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }));   // -> UploadId
await s3.send(new ListPartsCommand({ Bucket, Key, UploadId }));                    // verify parts on complete
await s3.send(new CompleteMultipartUploadCommand({
  Bucket, Key, UploadId,
  MultipartUpload: { Parts: [{ ETag, PartNumber }] },   // PartNumber 1..10000, consecutive, ascending
}));
await s3.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));
await s3.send(new HeadObjectCommand({ Bucket, Key }));                             // size check after complete
```

Notes:
- `endpoint` as a string overrides rule-based endpoint resolution; `forcePathStyle: true` is required for SeaweedFS/MinIO-style hosts.
- Part numbers: 1–10 000. With 64 MiB parts, 10 GiB = 160 parts (TD-09).
- `GetObjectCommand` input supports `ResponseContentDisposition`, `ResponseContentType`, `Range`.

### @aws-sdk/s3-request-presigner

Used by: TD-02 (presigned UploadPart), TD-08 (presigned GET / download).

```typescript
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// Part upload URL (browser PUTs the part directly to storage)
const partUrl = await getSignedUrl(
  publicS3,                                   // client built with S3_PUBLIC_ENDPOINT (host is part of the signature)
  new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
  { expiresIn: 3600 },
);

// Download (forces attachment); stream = same command without ResponseContentDisposition
const downloadUrl = await getSignedUrl(
  publicS3,
  new GetObjectCommand({ Bucket, Key, ResponseContentDisposition: 'attachment; filename="video.mp4"' }),
  { expiresIn: 3600 },
);
```

Notes:
- `expiresIn` default is 900 s; the project uses 3600 s (TD-12).
- `response-*` overrides require a signed request (presigned URL) — they are rejected on anonymous requests.
- The presigner forces `UNSIGNED-PAYLOAD` and excludes `content-type` from signed headers: part bodies are not hash-verified by the signature; integrity relies on the `ETag` returned and `ListParts` verification on `complete`.
- Sign against the public endpoint, otherwise the browser's `Host` will not match the signature.
