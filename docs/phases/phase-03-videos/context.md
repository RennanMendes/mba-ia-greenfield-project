---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-28T19:23:24-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-28T19:38:20-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-11-22T17:02:19-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-11-22T17:02:19-03:00"
  docs/phases/phase-02-auth/context.md: "2026-11-22T17:02:19-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-11-22T17:02:19-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in `docs/project-plan.md`._ The decisions doc scopes the phase to `nestjs-project/` (API, worker, storage, queue); `next-frontend/` is out of scope for this phase (backend-only deliverable).

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` _(derived from the TD scopes in the decisions doc; `docs/project-plan.md` names no subproject for this phase)_

**Deferred subprojects:** _None._

**Sequencing notes:** Depende de: Fase 01, Fase 02. Intro: "Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única."

**Neighbors (for boundary detection only):**

- **Phase 02:** Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 04:** Gerenciamento de Vídeos e Canal (depends on Fase 02, Fase 03)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Object Storage Service (S3-compatible backend) | decided | B (SeaweedFS) | — |
| phase-03-videos/TD-02 | phase | Cross-layer | Large-File Upload Protocol and Handshake (10GB) | decided | A | — |
| phase-03-videos/TD-03 | phase | Backend | Upload Completion Signal, Draft State Machine, Cleanup | decided | A | — |
| phase-03-videos/TD-04 | phase | Backend | Background Job Queue | decided | A | @nestjs/bullmq, bullmq |
| phase-03-videos/TD-05 | phase | Backend | Video Worker Topology | decided | A | — |
| phase-03-videos/TD-06 | phase | Backend | Media Processing — FFmpeg Integration and Input Sourcing | decided | A | — |
| phase-03-videos/TD-07 | phase | Cross-layer | Unique Public Video Identifier (URL) | decided | A | — |
| phase-03-videos/TD-08 | phase | Cross-layer | Media Delivery — Streaming and Download | decided | A | — |
| phase-03-videos/TD-09 | phase | Backend | Upload Validation Policy (type and size) | decided | A | — |
| phase-03-videos/TD-10 | phase | Backend | Thumbnail Frame Selection | decided | A | — |
| phase-03-videos/TD-11 | phase | Cross-layer | Media Access Policy (Phase 03) | decided | A | — |
| phase-03-videos/TD-12 | phase | Backend | Storage Layout, Presigned URL TTLs and CORS | decided | A | — |
| phase-03-videos/TD-13 | phase | Backend | S3 Client Library | decided | A | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-01, phase-03-videos/TD-12, phase-03-videos/TD-13 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-04, phase-03-videos/TD-05 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-09, phase-03-videos/TD-11 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-03 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-03, phase-03-videos/TD-05, phase-03-videos/TD-06 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06, phase-03-videos/TD-10 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-07 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-08, phase-03-videos/TD-11 |
| Download do vídeo pelo usuário | phase-03-videos/TD-08, phase-03-videos/TD-11 |

## Decisions Detail

_(current-phase TDs only — from decisions-detail-reader; Option-X prefixes stripped)_

### phase-03-videos/TD-01

**Recommendation:** SeaweedFS — keeps the all-in-Compose dev loop, is maintained, and because the app only speaks the S3 API, switching to Garage/managed S3 later is a config change; a Phase 03 spike must confirm multipart (parts > 5MiB, 10GB total), presigned PUT/GET and Range on the chosen image before TD-02 is locked. The spike is the first acceptance gate of the infrastructure SI; the image tag is pinned there. If the spike fails (multipart, presigned PUT/GET, CORS with exposed ETag or Range), the fallback store is Garage (S3 API only, config-only swap).
**Libraries:** —

### phase-03-videos/TD-02

**Recommendation:** the only option where file bytes bypass both Node hops while keeping resumability, using the S3 protocol already implied by TD-01; note this refines the diagram's "API → Storage: Uploads" into "API signs, Frontend uploads".
**Libraries:** —

### phase-03-videos/TD-03

**Recommendation:** deterministic, backend-only and portable across whichever store TD-01 selects; it reuses the queue chosen in TD-04 for the stale-upload reaper. Status lifecycle is `uploading → processing → ready | failed` with a nullable `failure_reason` (publication/visibility is a separate Phase 04 axis); the worker retries 3 times with exponential backoff before marking `failed`, and the original object stays in storage. The draft is created at init with `title` optional in the request (max 100 characters; default = file name without extension), stored NOT NULL. The reaper runs every 15 minutes as a BullMQ repeatable job in the worker: it aborts `uploading` drafts older than 24 hours (`AbortMultipartUpload`) and re-enqueues `processing` videos older than 1 hour that have no active job.
**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** BullMQ on Redis via `@nestjs/bullmq`: first-party Nest integration, retries/backoff/stalled-job recovery, and Redis is a visible queue service in Compose. The non-transactional enqueue is mitigated with `jobId = videoId` (idempotent) and the TD-03 reaper re-enqueuing videos stuck in `processing`. (Research originally favored pg-boss for transactional enqueue; the user chose A on 2026-11-28.)
**Libraries:** @nestjs/bullmq, bullmq

### phase-03-videos/TD-05

**Recommendation:** gets the diagram's isolated worker container without duplicating the domain model, matching the existing single-package backend.
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** metadata and one frame need only a fraction of the file; fall back to Option B per-job when the HTTP read fails, and keep wrappers out of a two-command use case.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** stable from the moment the draft is created, short and non-guessable, and uniqueness is enforced by an index. The 11-character base62 id is generated with `node:crypto` `randomBytes` (no `nanoid` dependency: v5 is ESM-only and the backend is CommonJS), with a retry on unique-constraint violation.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** keeps heavy traffic on storage while preserving per-request authorization for the visibility rules arriving in Phase 04; a public bucket can be introduced later for published thumbnails only. URLs are signed against a public storage endpoint (`S3_PUBLIC_ENDPOINT`) distinct from the internal Compose host, because the signature binds the host.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** `ffprobe` already runs in TD-06, so the authoritative check is free, and declared checks stop obvious misuse before 10GB is transferred. Limits (single config source): maximum size 10 GiB = 10,737,418,240 bytes; allowed extensions and MIME types `mp4` (`video/mp4`), `mov` (`video/quicktime`), `mkv` (`video/x-matroska`), `webm` (`video/webm`); multipart part size 64 MiB (160 parts for 10 GiB, far below the 10,000-part limit).
**Libraries:** —

### phase-03-videos/TD-10

**Recommendation:** deterministic and cheap with TD-06's ranged reads; format/dimensions (e.g., 1280×720 JPEG) fixed as constants shared with Phase 04's custom thumbnail upload.
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** writes always JWT + channel ownership; reads public for `ready`, owner-only (404 for others) for any other status, matching the overview and keeping Phase 04's visibility swap local.
**Libraries:** —

### phase-03-videos/TD-12

**Recommendation:** single private bucket `streamtube`, keys `videos/{videoId}/original.{ext}` and `videos/{videoId}/thumbnail.jpg` by internal UUID, presigned URLs valid for 1 hour, CORS configured by the idempotent bootstrap (allowed origins from configuration; `ETag` and range headers exposed).
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** the AWS SDK v3 is the reference client and keeps any S3-compatible store a configuration change; use two client configurations (internal Compose endpoint for server operations, public endpoint only for signing browser-facing URLs).
**Libraries:** @aws-sdk/client-s3, @aws-sdk/s3-request-presigner

## Inherited Decisions Detail

_(from phases-reader — Phase 01 and Phase 02 backend TDs, plus the 4 correlator-confirmed docs. The frontend slice `phase-02-auth-frontend` (TD-01..TD-07) was returned by phases-reader but is omitted here: Phase 03 is backend-only.)_

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.
**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.
**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.
**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.
**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.
**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.
**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.
**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.
**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.
**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.
**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.
**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.
**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.
**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.
**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` with the CLI plugin (`classValidatorShim: true`) — the only option that preserves `class-validator` (phase-02-auth/TD-06) without re-platforming; it infers schemas from existing decorators, keeping boilerplate low. Manual authoring discarded.
**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-02

**Recommendation:** Option C (runtime Swagger UI + exported `openapi.json`) — marginal cost over A is one npm script, and it gives a correct foundation for future frontend codegen without losing the interactive UI used by dev/QA.
**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Option B (Swagger UI only in dev/staging, via env flag) — consistent with the defensive posture from phase 02; the committed `openapi.json` serves as the spec consultable outside the UI.
**Libraries:** —

### next-frontend-config-base/TD-01

**Recommendation:** Zod 4 for the frontend env schema (type inference, Next.js/React 19 ecosystem fit, enables `@t3-oss/env-nextjs`). Frontend-only; backend keeps Joi.
**Libraries:** `zod`

### next-frontend-config-base/TD-02

**Recommendation:** `@t3-oss/env-nextjs` — type-level `NEXT_PUBLIC_` prefix enforcement, runtime leak detection and a single import path for env consumers. Frontend-only.
**Libraries:** `@t3-oss/env-nextjs`

### next-frontend-config-base/TD-03

**Recommendation:** Strict BFF — a single server-only `API_URL`; Route Handlers are the only NestJS caller, which eliminates CORS and public exposure of the backend URL. Constraint on Phase 03: the browser never calls the API directly.
**Libraries:** —

### next-frontend-openapi-typing/TD-01

**Recommendation:** `openapi-typescript` + `openapi-fetch` — types-first client; `paths` is the single contract anchor, also reused to type MSW handlers. Frontend-only.
**Libraries:** `openapi-typescript`, `openapi-fetch`

### next-frontend-openapi-typing/TD-02

**Recommendation:** Option B — committed local copy at `next-frontend/openapi.json` plus a repo-root sync script; keeps the two compose stacks independent and makes contract changes visible in PR review. Backend implication: the committed `nestjs-project/openapi.json` is the contract source.
**Libraries:** —

### next-frontend-openapi-typing/TD-03

**Recommendation:** Option C — committed generated types plus a CI freshness check covering `openapi.json` and `types.gen.ts`, so contract drift is visible and cannot merge accidentally.
**Libraries:** —

### next-frontend-openapi-typing/TD-04

**Recommendation:** Option A — single `lib/api/contracts.ts` with explicit aliases as the only importer of `paths`. Frontend-only.
**Libraries:** —

### next-frontend-openapi-typing/TD-05

**Recommendation:** Option A — hand-written MSW handlers typed via `paths`. Frontend-only.
**Libraries:** —

### next-frontend-msw-foundation/TD-01

**Recommendation:** Option B — per-domain handler modules under `mocks/handlers/<domain>.ts` plus a barrel. Frontend-only.
**Libraries:** —

### next-frontend-msw-foundation/TD-02

**Recommendation:** Option A — test-only `setupServer` at the foundation; browser worker deferred. Frontend-only.
**Libraries:** —

### next-frontend-msw-foundation/TD-03

**Recommendation:** Option D — hand-written deterministic defaults, with opt-in seeded faker scoped to bulk-collection builders. Frontend-only.
**Libraries:** —

### next-frontend-msw-foundation/TD-04

**Recommendation:** Option A — universal handler set loaded into `setupServer`, per-test `server.use(...)` overrides, `onUnhandledRequest: "error"`. Frontend-only.
**Libraries:** —

## Inherited Conventions

_(from phases-reader — sourced from prior phases)_

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

_(informational-only; plan-validate does NOT fire issues based on unaddressed entries. Rows are all frontend/UI deferrals from prior phases; Phase 03 is backend-only.)_

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

_(from skill `testing-guide-nestjs-project` — §3 Feature Implementation Checklist)_

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |

_Skill notes relevant to this phase: queue publishing and storage uploads are "service-to-external-system contracts" (integration against the real service from Compose); modules with `BullModule.registerQueue()` need a compilation test; concurrent video uploads are a listed race-condition test target._
