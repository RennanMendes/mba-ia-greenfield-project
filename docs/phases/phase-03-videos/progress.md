# phase-03-videos — Progress

**Status:** completed
**SIs:** 17/17 completed

### SI-03.1
- **Status:** completed
- **Tests:** env.validation 13 passing
- **Observations:** 
  - Created `.env` from `.env.example`; fixed unquoted `MAIL_FROM` in `.env.example` (broke Compose parsing, CRLF line endings stripped).
  - Added `src/test/setup-env.ts` (jest setupFiles in unit + e2e config): signs presigned URLs against the internal storage host while tests run in the Compose network.

### SI-03.2
- **Status:** completed
- **Tests:** spike 4 passing
- **Observations:** 
  - SeaweedFS pinned to `chrislusf/seaweedfs:4.55`; Redis `7.4-alpine`; S3 credentials in `nestjs-project/docker/seaweedfs-s3.json`.
  - Spike finding: AWS SDK default CRC32 flexible checksum breaks presigned UploadPart on SeaweedFS (BadDigest) — S3 clients must set `requestChecksumCalculation: 'WHEN_REQUIRED'` and `responseChecksumValidation: 'WHEN_REQUIRED'`.
  - Healthcheck uses 127.0.0.1 (localhost resolves to ::1, refused). Host-side check of a URL signed for `localhost:8333` still to be done manually.

### SI-03.3
- **Status:** completed
- **Tests:** 18 passing (storage suite)
- **Observations:** 
  - `StorageBootstrapService` runs in both API and worker (idempotent).
  - Clients set `requestChecksumCalculation/responseChecksumValidation: WHEN_REQUIRED` (see SI-03.2).

### SI-03.4
- **Status:** completed
- **Tests:** videos suite 10 passing; migrations 2; full DB-backed suites green
- **Observations:** 
  - Added the other side of the relation (`Channel.videos`, per entity rules) so every test DataSource entity list now includes `Video`; `cleanAllTables` deletes `videos` first.
  - `migrations.integration-spec` now drops leftover enum types before running (an aborted run left `verification_tokens_type_enum` behind and broke it).
  - Raised jest `testTimeout` to 30 s (unit + e2e): hooks that boot a Nest+TypeORM module exceeded the 5 s default in this environment even before this phase (reproduced on the pre-change tracked files).
  - `.env.example`/`.env` `MAIL_FROM` is single-quoted so Compose and dotenv both parse it.

### SI-03.5
- **Status:** completed
- **Tests:** guard spec 9 passing
- **Observations:** none

### SI-03.6
- **Status:** completed
- **Tests:** unit 12, integration 3+2, e2e 7 passing
- **Observations:** 
  - Added `src/test/e2e-helpers.ts` (boots AppModule with main.ts globals; creates a confirmed user+channel and signs a JWT) used by the spec-derived e2e files.
  - Spec-derived e2e written to `test/videos-upload-init.e2e-spec.ts`.
  - Controller carries full OpenAPI decorators already (per controller rules).

### SI-03.7
- **Status:** completed
- **Tests:** videos unit/integration 33 + e2e 14 passing
- **Observations:** 
  - Added `InvalidPartNumbersException` (errorCode `VALIDATION_ERROR`, 400) so the service can reject out-of-range part numbers with the contract's code.
  - Spec-derived e2e: `test/videos-upload-parts.e2e-spec.ts`.

### SI-03.8
- **Status:** completed
- **Tests:** queue suite 5 passing
- **Observations:** 
  - `@nestjs/bullmq@^12` is ESM-only (`type: module`) and cannot be loaded by this CommonJS backend; pinned `@nestjs/bullmq@^11.0.5` (supports Nest 11 + bullmq 6). `library-refs.md` version line corrected.
  - bullmq 6 no longer bundles ioredis: added `ioredis` as an explicit dependency (without it the queue fails at connection time).
  - `@nestjs/bullmq@^12` is ESM-only (`type: module`) and cannot be loaded by this CommonJS backend; pinned `@nestjs/bullmq@^11.0.5` (supports Nest 11 + bullmq 6). `library-refs.md` version line corrected.
  - bullmq 6 no longer bundles ioredis: added `ioredis` as an explicit dependency (without it the queue fails at connection time).

### SI-03.9
- **Status:** completed
- **Tests:** videos+queue 50 passing; e2e 22 passing
- **Observations:** 
  - Completion runs inside a transaction holding a `pessimistic_write` lock on the video row (ListParts → CompleteMultipartUpload → HeadObject → update); the job is enqueued after commit. Concurrent completions: one 202, one 409.
  - A final size mismatch marks the video `failed` (`SIZE_MISMATCH`) and answers 422 `UPLOAD_INCOMPLETE`.
  - ETags are compared ignoring surrounding quotes.
  - Spec-derived e2e: `test/videos-upload-complete.e2e-spec.ts`.

### SI-03.10
- **Status:** completed
- **Tests:** media suite 20 passing
- **Observations:** 
  - Added `MediaError` (codes PROBE_FAILED/NO_VIDEO_STREAM/UNSUPPORTED_CONTAINER/THUMBNAIL_FAILED) and `src/test/media-fixtures.ts` (lavfi-generated MP4/audio, no binary fixtures).
  - Thumbnail is letterboxed (scale + pad) so every thumbnail is exactly 1280x720.

### SI-03.11
- **Status:** completed
- **Tests:** processing suite 18 passing
- **Observations:** 
  - Permanent failures (`NO_VIDEO_STREAM`, `UNSUPPORTED_CONTAINER`, `SIZE_MISMATCH`, probe/thumbnail failing even on the local-download fallback) mark the video `failed` and throw BullMQ's `UnrecoverableError`; transient errors are rethrown for retry/backoff. The thumbnail also falls back to a downloaded copy when ffmpeg over the presigned URL fails.

### SI-03.12
- **Status:** completed
- **Tests:** processor unit 6 + integration 3 + worker module 1 + processing suite passing; worker container boots and stops on SIGTERM in ~1 s
- **Observations:** 
  - Extracted `DatabaseModule` and `configModuleOptions` (shared by `AppModule` and `WorkerModule`); API behaviour unchanged (app e2e passes).
  - `WorkerModule` imports `ChannelsModule` + `UsersModule` only so TypeORM can build Video→Channel→User entity metadata.
  - Worker runs with `ts-node` in dev (`npm run start:worker`); `start:worker:prod` runs `node dist/worker`. Not `nest start --entryFile`: two watchers would wipe each other's shared `dist/` (`deleteOutDir`).
  - Tests that use the queue compete with a running `worker` container — stop it (`docker compose stop worker`) before running integration/e2e suites.

### SI-03.13
- **Status:** completed
- **Tests:** videos.service unit 12 + integration 6 + e2e detail 8 passing
- **Observations:** 
  - `CurrentUser` now types its result as `JwtPayload | undefined` (optional-auth routes get no user for anonymous callers). `GET /videos/:publicId` uses `@OptionalAuth()` and documents the optional `Authorization` header with `@ApiHeader` instead of `@ApiBearerAuth`.
  - Spec-derived e2e: `test/videos-detail.e2e-spec.ts`.

### SI-03.14
- **Status:** completed
- **Tests:** delivery unit 5+util 6, integration 4, e2e 12 passing
- **Observations:** 
  - Spec-derived e2e: `test/videos-delivery.e2e-spec.ts`. URLs are JSON `{ url, expires_in }` (not redirects) so the owner can fetch non-ready videos with a Bearer header.

### SI-03.15
- **Status:** completed
- **Tests:** reaper integration 7 + scheduler 1 + producer 5 + processor unit 7 passing
- **Observations:** 
  - `VideoQueueProducer.enqueueProcessing` removes a retained *failed* job with the same id first: otherwise `queue.add` silently ignores the duplicate jobId and the reaper could never re-enqueue that video.
  - `VideoProcessingModule` now imports `QueueModule`; the reaper scheduler registers in the worker only (API does not import this module).
  - Post-phase fix (`bugfix/phase-03-test-teardown`): `video-processing.service.integration-spec.ts` destroyed only the DataSource, so the BullMQ connection opened through `QueueModule` stayed open and `npm test` never exited after all suites passed. The suite now calls `moduleRef.close()` in `afterAll`; the same fix was applied to `videos.service`, `video-uploads.service` and `video-delivery.service` integration specs, which import `VideosModule` (and through it `QueueModule`).
  - Post-phase fix (same branch): `migrations.integration-spec.ts` dropped the tables with parallel `DROP TABLE … CASCADE` queries, which intermittently deadlocked once `videos` (FK → `channels`) joined the list; a failed `afterAll` then skipped `dataSource.destroy()` and hung Jest. The tables are now dropped in a single statement and `destroy()` runs in a `finally`.

### SI-03.16
- **Status:** completed
- **Tests:** openapi-export integration 28 + e2e full flow 4 passing
- **Observations:** 
  - `openapi.json` regenerated with `npm run openapi:export` (+879 lines, 9 video routes). Note: that script runs under ts-node without the Nest CLI swagger plugin, so request DTO schemas export with empty `properties` — same as the existing `RegisterDto`/`LoginDto` (pre-existing limitation, out of scope).
  - Full-flow e2e boots `WorkerModule` in the same process with `VIDEO_PART_SIZE_BYTES=5 MiB` and a generated ~8 MB MP4 → 2 multipart parts, worker, ffprobe, thumbnail, Range stream, attachment download.

### SI-03.17
- **Status:** completed
- **Tests:** docs only (no tests); every cited file/script/variable checked against the tree
- **Observations:** 
  - Updated root and `nestjs-project` CLAUDE.md (services, readiness checks, worker/queue/storage, videos section, `S3_PUBLIC_ENDPOINT` exception, tests must stop the worker) and `docs/diagrams/software-arch.mermaid` (BullMQ/Redis, SeaweedFS, presigned-URL upload).
  - `test:e2e` now runs with `--runInBand` (the doc already said so; the script did not, and the e2e files share the database).
  - Host-side check done: a URL signed for `http://localhost:8333` downloads with curl from the host (HTTP 200).
