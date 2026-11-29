---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-11-22
scope_description: "Phase 03 — large-file upload (up to 10GB), object storage, background processing queue, metadata/thumbnail extraction, unique video URL, streaming and download"
---

# Technical Decisions — Upload and Video Processing

_Subprojects in scope:_

- `nestjs-project/` — API (draft pre-registration, upload orchestration, signed URLs), video worker (queue consumer + FFmpeg), storage and queue integration.
- `next-frontend/` — out of scope for this phase (backend-only deliverable); only the Cross-layer contracts TD-02, TD-03, TD-07 and TD-08 are consumed later by Phases 04/05.

**Inherited constraints (not reopened):** Phase 02 BFF decision (`technical-decisions-next-frontend-config-base/TD-03`: single server-only `API_URL`, the browser never calls the API directly), PostgreSQL 17 + TypeORM migrations (Phase 01), custom domain exception filter + class-validator DTOs + OpenAPI via `@nestjs/swagger` + committed `openapi.json` (Phases 02/ad-hoc), Docker Compose service-name networking (CLAUDE.md). `docs/diagrams/software-arch.mermaid` shows Frontend → Storage ("Streams"), API → Storage ("Uploads"), API → Queue, Worker → Storage/DB; queue technology is "TBD" and storage is "S3 or MinIO".

---

## TD-01: Object Storage Service (S3-compatible backend)

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** Compose currently has only `db` and `mailpit`. A storage service is needed for dev (and a production-compatible target). The architecture says "S3 or MinIO", but the MinIO Community Edition was put in maintenance mode in Dec 2025, stopped publishing official binaries/container images and the repo was later archived, with CVEs reported against the last release ([InfoQ](https://www.infoq.com/news/2025/12/minio-s3-api-alternatives), [dev.to summary](https://dev.to/rosgluk/minio-ce-in-2026-retired-upstream-source-only-and-what-to-use-1k02)). The decision constrains TD-02 (needs multipart + presigned URLs + CORS) and TD-08 (needs HTTP Range). Whatever is chosen is addressed through the S3 API, so the application code is portable.

**Options:**

### Option A: MinIO (community, self-built or pinned old image)
- Original project default and what the diagram names. Requires building from source or pinning a stale, unpatched image.
- **Pros:** most tutorials/examples; behavior known.
- **Cons:** upstream unmaintained, known CVEs, no official images; a poor foundation for a greenfield project.

### Option B: SeaweedFS (S3 gateway)
- Actively maintained Apache-2.0 distributed store with an S3 API (`weed server -s3` single container for dev).
- **Pros:** actively maintained, single-binary dev setup, S3 multipart + presigned + CORS supported, admin UI.
- **Cons:** S3 compatibility is broad but not complete; must be validated for multipart on 10GB objects and Range reads; different ops model than MinIO.

### Option C: Garage
- Lightweight Rust S3-compatible store aimed at self-hosting.
- **Pros:** very small footprint, simple config.
- **Cons:** narrower S3 feature coverage (verify presigned multipart, CORS, lifecycle); smaller ecosystem.

### Option D: Real AWS S3 / managed provider even in dev
- Use a managed bucket (or LocalStack) from day one.
- **Pros:** exact production semantics.
- **Cons:** breaks the "everything runs in Docker Compose" principle, needs credentials/cost for every contributor.

**Recommendation:** Option B (SeaweedFS) — keeps the all-in-Compose dev loop, is maintained, and because the app only speaks the S3 API, switching to Garage/managed S3 later is a config change; a Phase 03 spike must confirm multipart (parts > 5MiB, 10GB total), presigned PUT/GET and Range on the chosen image before TD-02 is locked. The spike is the first acceptance gate of the infrastructure SI; the image tag is pinned there. If the spike fails (multipart, presigned PUT/GET, CORS with exposed ETag or Range), the fallback store is Garage (S3 API only, config-only swap).

**Decision:** Option B (SeaweedFS, single-container `weed server -s3` in Compose). Decided 2026-11-28. Verification that motivated the choice: `minio/minio` returns 404 on Docker Hub (while `library/postgres` returns 200) and `quay.io/minio/minio` requires authentication, so no public official MinIO image could be confirmed; `chrislusf/seaweedfs` exists on Docker Hub. The brief names MinIO as the local default but frames the open point as *how* to use S3-compatible storage; the app speaks only the S3 API, so the diagram's "S3/MinIO" remains valid. The infra SI must open with a spike confirming multipart parts > 5MiB (10GB total), presigned PUT/GET, CORS with exposed ETag and HTTP Range on the pinned image tag; fallback store if the spike fails: Garage.

---

## TD-02: Large-File Upload Protocol and Handshake (10GB)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance; Pré-cadastro automático do vídeo como rascunho ao iniciar o upload

**Context:** The browser talks only to the Next.js BFF (inherited, API URL is server-only), and the API is a single Node process. Proxying 10GB through BFF + API would consume bandwidth/sockets on both and is hostile to "no performance impact". The draft video row must be created when the upload starts (the init call). Both subprojects change: the API owns init/sign/complete endpoints; the frontend owns the part-slicing client and any public storage endpoint env key (new cross-component key: schema + compose + `.env.example`). Depends on TD-01 (S3 multipart/CORS support) and feeds TD-03.

**Options:**

### Option A: Presigned S3 multipart upload, browser → storage directly
- `POST /videos/uploads` (via BFF) creates the draft, calls `CreateMultipartUpload`, returns `uploadId` + presigned `UploadPart` URLs (batch, refreshable). Browser PUTs parts (e.g., 64–128MiB, a few in parallel) straight to storage, then calls complete with the ETags.
- **Pros:** API/BFF never touch file bytes; native S3 resumability (re-list parts); parallel parts; scales with storage; matches diagram "Frontend → Storage".
- **Cons:** storage must be browser-reachable with CORS (ETag exposed); part-management logic lives in the client; the 10,000-part limit constrains part size (≥ ~1MiB at 10GB, practically 64MiB+).

### Option B: tus resumable protocol (tusd or `@tus/server`)
- Dedicated tus endpoint (tusd container → S3 backend, or `@tus/server` in Nest) receives chunks via `tus-js-client`.
- **Pros:** open resumable standard, mature client, storage-agnostic.
- **Cons:** extra service (tusd) or bytes flowing through Node (`@tus/server`); must be proxied/exposed past the BFF anyway; hook plumbing to create the draft and detect completion.

### Option C: API-proxied streaming multipart (busboy → S3 `Upload`)
- Browser POSTs a single multipart stream through BFF → API, which streams to storage without buffering.
- **Pros:** simplest client, single auth path, no public storage endpoint.
- **Cons:** one 10GB request through two Node hops, no resume, long-lived connection vulnerable to timeouts/proxy limits; ties up API capacity (the exact thing the requirement forbids).

**Recommendation:** Option A — the only option where file bytes bypass both Node hops while keeping resumability, using the S3 protocol already implied by TD-01; note this refines the diagram's "API → Storage: Uploads" into "API signs, Frontend uploads".

**Decision:** Option A (presigned S3 multipart, browser → storage directly; ~64 MiB parts). Decided 2026-11-28.

---

## TD-03: Upload Completion Signal, Draft State Machine and Abandoned-Upload Cleanup

**Scope:** Backend

**Capability:** Pré-cadastro automático do vídeo como rascunho ao iniciar o upload; Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Something must move the draft from `uploading` to `processing` and enqueue the job exactly once, and uploads that are never finished (10GB of orphan parts) must not leak storage. The status values and transitions are a contract with TD-04/05 (worker updates the row) and with later phases (publish rules). Depends on TD-02 and TD-04.

**Options:**

### Option A: Client-confirmed completion, server-verified
- Client calls `POST /videos/uploads/:id/complete`; API calls `CompleteMultipartUpload`/`HeadObject` to verify size, flips status and enqueues the job in one DB transaction. A scheduled job aborts stale `uploading` drafts (`AbortMultipartUpload`) after N hours.
- **Pros:** deterministic, no dependency on storage eventing; verification prevents lying clients; easy to test.
- **Cons:** if the client dies after the last part but before `complete`, the draft stays stuck until the reaper runs.

### Option B: Storage event notifications drive completion
- Bucket events (webhook/queue) trigger status change and enqueue.
- **Pros:** works even if the client disappears.
- **Cons:** event support is uneven across S3-compatible stores (TD-01 candidates), extra moving part, harder local testing; still requires multipart completion by someone.

### Option C: Option A plus bucket lifecycle rule for abandoned multipart uploads
- As A, but cleanup is delegated to `AbortIncompleteMultipartUpload` lifecycle policy instead of a reaper job.
- **Pros:** no cleanup code.
- **Cons:** lifecycle support varies by store/TD-01 choice and is day-granular; DB drafts still need their own cleanup/state handling.

**Recommendation:** Option A — deterministic, backend-only and portable across whichever store TD-01 selects; it reuses the queue chosen in TD-04 for the stale-upload reaper. Status lifecycle is `uploading → processing → ready | failed` with a nullable `failure_reason` (publication/visibility is a separate Phase 04 axis); the worker retries 3 times with exponential backoff before marking `failed`, and the original object stays in storage. The draft is created at init with `title` optional in the request (max 100 characters; default = file name without extension), stored NOT NULL. The reaper runs every 15 minutes as a BullMQ repeatable job in the worker: it aborts `uploading` drafts older than 24 hours (`AbortMultipartUpload`) and re-enqueues `processing` videos older than 1 hour that have no active job.

**Decision:** Option A (client-confirmed `complete`, server-verified via `ListParts`/`HeadObject`, plus a scheduled reaper for stale uploads and stuck `processing` videos). Decided 2026-11-28. Refinements decided 2026-11-28: optional `title` at init defaulting to the file name; reaper every 15 min via BullMQ repeatable job in the worker, 24h stale-upload TTL, 1h stuck-`processing` TTL.

**Status lifecycle (decided with this TD):** `uploading → processing → ready | failed`, with a nullable `failure_reason`. `uploading` is the draft pre-registration state created at init; publication/visibility is a separate axis owned by Phase 04. **Failure policy:** 3 attempts with exponential backoff in the worker; after exhaustion the video becomes `failed` with `failure_reason` and the original object stays in storage.

---

## TD-04: Background Job Queue

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The diagram leaves the queue as "TBD". The API publishes a "process video" job on upload completion; the worker container consumes it, with retries and idempotency (a job may run twice). Job volume is low (one per upload) but jobs are long (minutes on 10GB) and must survive restarts. The choice decides whether a new infrastructure service enters Compose.

**Options:**

### Option A: BullMQ on Redis (`@nestjs/bullmq`)
- Official NestJS integration (`@nestjs/bullmq` 11.x is current), with retries, backoff, concurrency, progress, stalled-job recovery.
- **Pros:** the default NestJS answer, rich features and dashboards, best-documented.
- **Cons:** adds Redis to Compose; enqueue is not transactional with the Postgres status update (needs outbox/compensation); Redis persistence config needed for durability.

### Option B: pg-boss (queue on PostgreSQL)
- Jobs live in the existing PostgreSQL 17 using `SKIP LOCKED`; retries, delayed/scheduled jobs, singleton keys, expiration.
- **Pros:** no new infra; enqueue can share the transaction with the draft status change (no dual-write); also covers the scheduled reaper from TD-03; singleton keys give idempotency per video.
- **Cons:** no first-party Nest module (thin custom provider); lower throughput ceiling (irrelevant at this volume); fewer ready-made dashboards; adds queue load to the main DB.

### Option C: RabbitMQ (`@nestjs/microservices` RMQ)
- Broker-based queue with acks and dead-letter exchanges.
- **Pros:** robust delivery semantics, scalable consumers.
- **Cons:** heaviest new service, no built-in delayed/scheduled jobs without plugins, overkill here.

**Recommendation:** Option A — BullMQ on Redis via `@nestjs/bullmq`: first-party Nest integration, retries/backoff/stalled-job recovery, and Redis is a visible queue service in Compose. The non-transactional enqueue is mitigated with `jobId = videoId` (idempotent) and the TD-03 reaper re-enqueuing videos stuck in `processing`. (Research originally favored pg-boss for transactional enqueue; the user chose A on 2026-11-28.)

**Decision:** Option A (BullMQ on Redis via `@nestjs/bullmq`; Redis as a visible Compose service). Decided 2026-11-28. Non-transactional enqueue is mitigated with `jobId = videoId` (idempotent) and the reaper from TD-03 re-enqueuing videos stuck in `processing`.
**Libraries:** @nestjs/bullmq, bullmq

---

## TD-05: Video Worker Topology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas); Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** The diagram has a separate "Video Worker (FFmpeg)" container. FFmpeg is CPU/disk heavy and must not share a process with the API. The worker needs the `Video` entity, config and DB access. Affects `compose.yaml` (new service/image with ffmpeg) and code organization (CLAUDE.md single-responsibility).

**Options:**

### Option A: Second entrypoint inside `nestjs-project/` (Nest standalone application context)
- `worker.ts` bootstraps `NestFactory.createApplicationContext(WorkerModule)`; shared entities/config; separate Compose service from the same codebase with a worker image that includes ffmpeg.
- **Pros:** reuses entities, config (Joi/registerAs) and tests; one dependency tree; API image stays free of ffmpeg.
- **Cons:** two deployables share one package; requires discipline to keep API-only modules out of the worker module.

### Option B: Separate subproject `video-worker/` (own package)
- Independent Node project (or other language) with its own entities/config copy.
- **Pros:** hard isolation, independent scaling/release.
- **Cons:** duplicates entities and config or needs a shared package (monorepo tooling not present); more CI/compose surface for one consumer.

### Option C: In-process consumer inside the API
- Queue processor registered in the API app.
- **Pros:** zero extra deployment.
- **Cons:** FFmpeg contends with request handling; violates the diagram and the "no performance impact" goal.

**Recommendation:** Option A — gets the diagram's isolated worker container without duplicating the domain model, matching the existing single-package backend.

**Decision:** Option A (second entrypoint `worker.ts` in `nestjs-project/` with `createApplicationContext`; separate Compose service whose image includes ffmpeg). Decided 2026-11-28.

---

## TD-06: Media Processing — FFmpeg Integration and Input Sourcing

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados); Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker must run `ffprobe` (duration, codecs, resolution) and extract a frame from objects up to 10GB. This phase does not transcode (the original is served), so the choice is about how the file reaches FFmpeg and how FFmpeg is driven. Depends on TD-01/TD-05.

**Options:**

### Option A: Direct `child_process.spawn` of `ffprobe`/`ffmpeg` against a presigned GET URL
- FFmpeg reads over HTTP with Range requests, so only the needed bytes (moov atom, one frame's neighborhood) are fetched; no local copy.
- **Pros:** negligible disk/IO for 10GB files; fast; fewer dependencies; full control of arguments and stderr parsing.
- **Cons:** relies on files being seekable (MP4 with `moov` at the end can cause extra range reads); needs timeouts/error mapping; HTTP-input behavior must be tested against TD-01's store.

### Option B: Download to worker-local temp disk, then process
- Stream the object to a temp volume, run ffprobe/ffmpeg on the file, delete.
- **Pros:** most robust for any container format.
- **Cons:** needs ≥10GB scratch per concurrent job, slow for a 10GB download just to read a header; cleanup logic.

### Option C: Wrapper library (`fluent-ffmpeg` or similar) over either input mode
- **Pros:** fluent API, progress events.
- **Cons:** `fluent-ffmpeg` is no longer actively maintained; extra abstraction for two simple commands.

**Recommendation:** Option A — metadata and one frame need only a fraction of the file; fall back to Option B per-job when the HTTP read fails, and keep wrappers out of a two-command use case.

**Decision:** Option A (`spawn` of `ffprobe`/`ffmpeg` against a presigned GET URL with Range reads; per-job fallback to temp-disk download; no wrapper library). Decided 2026-11-28.

---

## TD-07: Unique Public Video Identifier (URL)

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** The id appears in watch URLs (`/watch/<id>`) built by the frontend and resolved by the API, so the format is a contract. A draft exists before it has a title, so a title-derived slug cannot be the key. Collision-freedom must be guaranteed by the database, not by luck.

**Options:**

### Option A: Short random id (e.g., 11 chars base62/nanoid) in a unique-indexed `public_id` column
- Generated server-side at draft creation; INSERT retries on unique violation.
- **Pros:** short, YouTube-like, non-enumerable, DB-enforced uniqueness; internal numeric/UUID PK unaffected.
- **Cons:** extra column; custom generator (tiny); collision retry path to test.

### Option B: UUID (v4/v7) as both PK and URL
- **Pros:** no custom code, collision negligible; one identifier.
- **Cons:** 36-char ugly URLs; v7 leaks creation time; couples public URL to the primary key.

### Option C: Title slug + short suffix
- `my-video-title-x7Kq`.
- **Pros:** SEO-friendly, readable.
- **Cons:** title unknown at draft time and editable later (Phase 04) → URLs change or stale slugs; needs redirect logic.

**Recommendation:** Option A — stable from the moment the draft is created, short and non-guessable, and uniqueness is enforced by an index. The 11-character base62 id is generated with `node:crypto` `randomBytes` (no `nanoid` dependency: v5 is ESM-only and the backend is CommonJS), with a retry on unique-constraint violation.

**Decision:** Option A (`public_id`, 11-char base62 generated with `node:crypto`, unique index, retry on collision). Decided 2026-11-28; generator refined 2026-11-28 (no `nanoid`).

---

## TD-08: Media Delivery — Streaming and Download

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário

**Context:** Playback needs HTTP Range support (the `<video>` element seeks by Range); download needs an attachment disposition. The diagram shows Frontend → Storage for streaming, but Phase 04 introduces draft/unlisted visibility so media access cannot be unconditionally public. Both sides are affected: the API decides access, the frontend consumes URLs in a player/link. Depends on TD-01 and TD-02 (storage must be browser-reachable).

**Options:**

### Option A: API issues short-lived presigned GET URLs; browser fetches from storage
- Endpoint returns a presigned URL (e.g., 1h TTL); download variant sets `response-content-disposition=attachment`. Storage serves Range natively.
- **Pros:** no media bytes through API/BFF; access control enforced at signing time (draft/unlisted ready); native Range.
- **Cons:** URLs expire (player must re-request on long sessions); URLs are not stable/cacheable; extra request before play.

### Option B: Public-read bucket with unguessable keys
- Frontend builds URLs directly from the key.
- **Pros:** simplest, cacheable, CDN-friendly.
- **Cons:** no access control — a leaked key exposes drafts/unlisted forever; contradicts later visibility rules.

### Option C: API proxy endpoint with Range support
- API streams from storage honoring `Range`.
- **Pros:** full control and auth per request, stable URL.
- **Cons:** all playback traffic and 10GB downloads pass through Node (and the BFF), the exact load the phase wants to avoid.

**Recommendation:** Option A — keeps heavy traffic on storage while preserving per-request authorization for the visibility rules arriving in Phase 04; a public bucket can be introduced later for published thumbnails only. URLs are signed against a public storage endpoint (`S3_PUBLIC_ENDPOINT`) distinct from the internal Compose host, because the signature binds the host.

**Decision:** Option A (short-lived presigned GET URLs; download via `response-content-disposition=attachment`). Decided 2026-11-28. Note: URLs are signed against a public storage endpoint (`S3_PUBLIC_ENDPOINT`) distinct from the internal Compose host, since the signature binds the host.

---

## TD-09: Upload Validation Policy (type and size)

**Scope:** Backend

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** With direct-to-storage upload (TD-02) the API never sees the bytes, so validation must be designed deliberately: the 10GB cap, the allowed formats, and how a non-video upload is rejected. Values (limit, allowlist, part size) are cross-referenced by DTO validation, presign logic and worker, so they should be one config source.

**Options:**

### Option A: Declared-metadata check at init + authoritative `ffprobe` check in the worker
- Init validates declared size ≤ 10GB and an extension/MIME allowlist (e.g., mp4, mov, mkv, webm); `complete` verifies actual object size via `HeadObject`; the worker rejects files with no video stream and sets status `failed` with a reason.
- **Pros:** cheap early rejection plus a trustworthy final check; no bytes read by the API.
- **Cons:** an invalid file is only detected after upload; failed-state UX/cleanup to define.

### Option B: Trust declared metadata only
- **Pros:** simplest.
- **Cons:** any file can be uploaded as "video"; storage abuse; later phases break on non-media objects.

### Option C: Content-sniff the first bytes before `complete` (API reads the first part)
- **Pros:** earlier rejection of obvious non-videos.
- **Cons:** API reads from storage during completion; magic bytes cover few containers, still needs ffprobe.

**Recommendation:** Option A — `ffprobe` already runs in TD-06, so the authoritative check is free, and declared checks stop obvious misuse before 10GB is transferred. Limits (single config source): maximum size 10 GiB = 10,737,418,240 bytes; allowed extensions and MIME types `mp4` (`video/mp4`), `mov` (`video/quicktime`), `mkv` (`video/x-matroska`), `webm` (`video/webm`); multipart part size 64 MiB (160 parts for 10 GiB, far below the 10,000-part limit).

**Decision:** Option A (declared size ≤ 10GB and extension/MIME allowlist at init; real size via `HeadObject` at `complete`; authoritative `ffprobe` check in the worker, `failed` with reason when there is no video stream). Decided 2026-11-28. Limits decided 2026-11-28: 10 GiB; mp4, mov, mkv, webm; 64 MiB parts.

---

## TD-10: Thumbnail Frame Selection

**Scope:** Backend

**Capability:** Geração automática de thumbnail a partir de um frame do vídeo

**Context:** The worker must pick one frame and store it as an image. Poor choices (black first frame, fade-in) produce useless thumbnails. Frame choice affects worker run time and the stored asset contract (format/dimensions) read by later phases (listing cards, Phase 04 custom thumbnails replace it).

**Options:**

### Option A: Fixed relative position (e.g., 10% of duration), JPEG
- One seek + single frame decode.
- **Pros:** fast, deterministic, easy to test; avoids intro black frames for most videos.
- **Cons:** can still land on a transition; very short videos need a floor/clamp.

### Option B: FFmpeg `thumbnail` filter over a sampled window
- Picks the most representative frame among N candidates.
- **Pros:** better visual quality.
- **Cons:** decodes many frames (slow over HTTP-ranged 10GB inputs), non-deterministic across versions.

### Option C: Fixed timestamp (e.g., 1s)
- **Pros:** simplest.
- **Cons:** frequently a black/intro frame, breaks on shorter files.

**Recommendation:** Option A — deterministic and cheap with TD-06's ranged reads; format/dimensions (e.g., 1280×720 JPEG) fixed as constants shared with Phase 04's custom thumbnail upload.

**Decision:** Option A (fixed position at 10% of duration with a floor for short videos, JPEG, fixed dimensions shared as constants). Decided 2026-11-28.

---

## TD-11: Media Access Policy (Phase 03)

**Scope:** Cross-layer

**Capability:** Reprodução via streaming (sem necessidade de download completo); Download do vídeo pelo usuário; Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** The phase exposes write endpoints (init, part URLs, complete, abort) and read endpoints (video details, stream URL, download URL, thumbnail URL), but no earlier TD fixes who may call them. The project overview says anonymous users can watch freely; Phase 04 adds public/unlisted visibility, so the Phase 03 rule must be a temporary baseline that Phase 04 replaces. Feeds the Authorization Matrix and the Error Catalog. Depends on TD-03 (statuses) and TD-08 (signed URLs).

**Options:**

### Option A: Public when `ready`, owner-only otherwise
- Write operations require JWT and ownership (the video's channel belongs to the authenticated user). Read operations for a `ready` video are `@Public()`; for `uploading`/`processing`/`failed` only the owner may read, and everyone else receives 404.
- **Pros:** matches "anonymous users can watch freely"; 404 does not leak the existence of unfinished videos; Phase 04 only has to swap the `ready` rule for visibility.
- **Cons:** every `ready` video is publicly reachable until Phase 04 introduces unlisted.

### Option B: Authenticated users only
- **Pros:** simple.
- **Cons:** contradicts anonymous watching.

### Option C: Owner only until Phase 04
- **Pros:** most restrictive.
- **Cons:** nobody but the owner can watch in Phase 03.

**Recommendation:** Option A — writes always JWT + channel ownership; reads public for `ready`, owner-only (404 for others) for any other status, matching the overview and keeping Phase 04's visibility swap local.

**Decision:** Option A (public when `ready`, owner-only otherwise with 404 for non-owners; writes require JWT + ownership). Decided 2026-11-28.
**Libraries:** —

---

## TD-12: Storage Layout, Presigned URL TTLs and CORS

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** TD-01/TD-02/TD-08 fix the protocol but not how the store is organized. The brief asks the research to decide bucket/key organization. Keys must stay stable for the life of a video, independent of the public URL identifier (TD-07). Depends on TD-01 (store), TD-02 (multipart), TD-08 (signed GET).

**Options:**

### Option A: One private bucket, keys by internal video id
- Bucket `streamtube`; keys `videos/{videoId}/original.{ext}` and `videos/{videoId}/thumbnail.jpg`, where `{videoId}` is the internal UUID primary key. Idempotent bucket bootstrap with CORS at startup/compose init. Presigned part URLs and GET URLs expire in 1 hour (parts refreshable through the API).
- **Pros:** one bucket to configure; keys never change; no coupling with `public_id`.
- **Cons:** a public bucket for thumbnails later needs a policy or a second bucket.

### Option B: Two buckets (videos and thumbnails)
- **Pros:** separate policies from day one.
- **Cons:** double bootstrap/config for no Phase 03 need.

### Option C: One bucket, keys by `public_id`
- **Pros:** readable keys.
- **Cons:** couples storage keys to the public identifier.

**Recommendation:** Option A — single private bucket `streamtube`, keys `videos/{videoId}/original.{ext}` and `videos/{videoId}/thumbnail.jpg` by internal UUID, presigned URLs valid for 1 hour, CORS configured by the idempotent bootstrap (allowed origins from configuration; `ETag` and range headers exposed).

**Decision:** Option A (one private bucket `streamtube`; keys by internal video id; 1-hour presigned URLs; idempotent bootstrap with CORS). Decided 2026-11-28.
**Libraries:** —

---

## TD-13: S3 Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** TD-01/TD-02/TD-08 require multipart operations, presigned URLs and object reads against an S3-compatible store, and no TD names the client library. The choice must stay portable across SeaweedFS, Garage and managed S3 (TD-01 fallback).

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- **Pros:** reference S3 implementation; modular; supports multipart, presigned PUT/GET, custom endpoint with path-style addressing.
- **Cons:** larger dependency tree.

### Option B: `minio` JS client
- **Pros:** compact API.
- **Cons:** tied to the MinIO ecosystem the project is moving away from.

**Recommendation:** Option A — the AWS SDK v3 is the reference client and keeps any S3-compatible store a configuration change; use two client configurations (internal Compose endpoint for server operations, public endpoint only for signing browser-facing URLs).

**Decision:** Option A (AWS SDK v3). Decided 2026-11-28.
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Object Storage Service | B (SeaweedFS) | B (SeaweedFS) |
| TD-02 | Cross-layer | Large-File Upload Protocol and Handshake | A (presigned S3 multipart, direct) | A |
| TD-03 | Backend | Completion Signal, Draft State Machine, Cleanup | A (client-confirmed, server-verified) | A |
| TD-04 | Backend | Background Job Queue | B (pg-boss) | A (BullMQ + Redis) |
| TD-05 | Backend | Video Worker Topology | A (second entrypoint in nestjs-project) | A |
| TD-06 | Backend | FFmpeg Integration and Input Sourcing | A (spawn on presigned GET) | A |
| TD-07 | Cross-layer | Unique Public Video Identifier (URL) | A (short random `public_id`) | A |
| TD-08 | Cross-layer | Media Delivery — Streaming and Download | A (presigned GET URLs) | A |
| TD-09 | Backend | Upload Validation Policy | A (declared + ffprobe) | A |
| TD-10 | Backend | Thumbnail Frame Selection | A (10% position, JPEG) | A |
| TD-11 | Cross-layer | Media Access Policy (Phase 03) | A (public if ready, owner otherwise) | A |
| TD-12 | Backend | Storage Layout, Presigned TTLs and CORS | A (one bucket, keys by internal id) | A |
| TD-13 | Backend | S3 Client Library | A (AWS SDK v3) | A |
