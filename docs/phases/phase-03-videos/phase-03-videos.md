---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-28T19:38:23-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-28T19:38:20-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-28T19:23:24-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-config-base.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-openapi-typing.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-next-frontend-msw-foundation.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-11-22T17:02:19-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-11-22T17:02:19-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Entregar o upload de vídeos de até 10 GiB sem impacto na API (multipart direto navegador → storage, a API apenas assina), o pré-cadastro do vídeo como rascunho, o processamento automático em segundo plano (duração, metadados e thumbnail via fila e worker com FFmpeg), a URL pública única por vídeo e a entrega por streaming e download via URLs pré-assinadas.

---

## Step Implementations

### SI-03.1 — Instalar dependências e criar namespaces de configuração

**Description:** Instala as bibliotecas de fila e de cliente S3, cria os namespaces `storage`, `queue` e `video` no padrão `registerAs` da Fase 01 e estende o schema Joi, para que todo o resto da fase leia configuração de uma única fonte.

**Technical actions:**

1. Instalar em `nestjs-project`: `@nestjs/bullmq`, `bullmq` (per `phase-03-videos/TD-04`), `@aws-sdk/client-s3` e `@aws-sdk/s3-request-presigner` (per `phase-03-videos/TD-13`) — versões conforme `library-refs.md`, fixadas no `package.json`
2. Criar `src/config/storage.config.ts` — `registerAs('storage', ...)` lendo `S3_ENDPOINT` (endpoint interno do Compose), `S3_PUBLIC_ENDPOINT` (host usado só para assinar URLs de navegador), `S3_REGION` (default `us-east-1`), `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` (default `streamtube`) e `S3_CORS_ALLOWED_ORIGINS` (lista separada por vírgula → `string[]`) (per `phase-03-videos/TD-08`, `phase-03-videos/TD-12`, `phase-03-videos/TD-13`)
3. Criar `src/config/queue.config.ts` — `registerAs('queue', ...)` lendo `REDIS_HOST` (default `redis`) e `REDIS_PORT` (default `6379`) (per `phase-03-videos/TD-04`)
4. Criar `src/config/video.config.ts` — `registerAs('video', ...)` lendo `VIDEO_MAX_SIZE_BYTES` (default `10737418240`), `VIDEO_PART_SIZE_BYTES` (default `67108864`), `VIDEO_URL_TTL_SECONDS` (default `3600`), `VIDEO_UPLOAD_EXPIRATION_HOURS` (default `24`), `VIDEO_PROCESSING_TIMEOUT_HOURS` (default `1`) e `VIDEO_REAPER_INTERVAL_MINUTES` (default `15`) (per `phase-03-videos/TD-03`, `phase-03-videos/TD-09`, `phase-03-videos/TD-12`)
5. Atualizar `src/config/env.validation.ts` (S3_ENDPOINT, S3_PUBLIC_ENDPOINT, S3_ACCESS_KEY e S3_SECRET_KEY obrigatórios; demais com default), registrar os três namespaces em `ConfigModule.forRoot({ load })` no `AppModule` e adicionar as variáveis ao `.env.example` com valores compatíveis com o Compose (hosts `storage` e `redis`; `S3_PUBLIC_ENDPOINT=http://localhost:8333`, única exceção prevista à regra "nunca localhost" porque a assinatura inclui o host)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` | Integration: variáveis S3 obrigatórias rejeitadas quando ausentes, defaults de `video`/`queue` aplicados, `S3_CORS_ALLOWED_ORIGINS` aceito | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- A aplicação sobe sem erro quando todas as variáveis novas estão definidas, e `GET /` continua retornando `200`
- Subir a aplicação sem `S3_ENDPOINT` (ou sem `S3_ACCESS_KEY`) falha na validação Joi do bootstrap listando a variável ausente
- Sem nenhuma variável `VIDEO_*` definida, a configuração resolvida usa limite de `10737418240` bytes, partes de `67108864` bytes e URLs de `3600` segundos
- `.env.example` contém todas as variáveis novas, com `S3_ENDPOINT` apontando para o host `storage` e `REDIS_HOST` para `redis`

---

### SI-03.2 — Infra: SeaweedFS, Redis, FFmpeg e spike do storage

**Description:** Sobe o storage S3, o Redis e o FFmpeg no ambiente Compose e valida com um spike que o storage escolhido suporta multipart, URLs pré-assinadas, CORS com `ETag` exposto e `Range` — este é o primeiro gate da fase.

**Technical actions:**

1. Adicionar o serviço `storage` em `compose.yaml` — imagem `chrislusf/seaweedfs` **com tag fixada** (descoberta e registrada aqui; `latest` e `dev` proibidos), `server -s3` expondo a porta `8333`, credenciais S3 alinhadas a `S3_ACCESS_KEY`/`S3_SECRET_KEY`, volume nomeado, healthcheck; `nestjs-api` passa a depender dele (per `phase-03-videos/TD-01`)
2. Adicionar o serviço `redis` em `compose.yaml` — imagem Redis com tag fixada, healthcheck `redis-cli ping`; `nestjs-api` passa a depender dele (per `phase-03-videos/TD-04`)
3. Instalar `ffmpeg` (que traz `ffprobe`) na linha `apt install` de `Dockerfile.dev`, para que API, worker e testes usem o mesmo binário (per `phase-03-videos/TD-06`)
4. Criar `src/storage/storage-spike.integration-spec.ts` — usando o AWS SDK diretamente: multipart com 2 partes de 5 MiB ou mais enviadas por `PUT` pré-assinado, `CompleteMultipartUpload`, `GET` pré-assinado completo e com `Range`, e `PutBucketCors` seguido de verificação de `ETag` exposto (per `phase-03-videos/TD-01`)
5. Se qualquer verificação do spike falhar, executar o plano B da TD-01: substituir o serviço `storage` por Garage (apenas API S3, troca só de configuração), repetir o spike e registrar a troca na seção de storage do `nestjs-project/CLAUDE.md` na SI-03.17 (per `phase-03-videos/TD-01`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Storage S3 (SeaweedFS) | Integration: multipart > 5 MiB, `PUT`/`GET` pré-assinados, `Range`, CORS com `ETag` exposto | `src/storage/storage-spike.integration-spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `docker compose up -d storage redis` deixa ambos os serviços saudáveis em `docker compose ps`
- `docker compose exec nestjs-api ffprobe -version` e `docker compose exec nestjs-api ffmpeg -version` terminam com código `0`
- Um objeto enviado em 2 partes via `PUT` pré-assinado e finalizado com `CompleteMultipartUpload` pode ser baixado integralmente via `GET` pré-assinado
- Um `GET` pré-assinado com cabeçalho `Range: bytes=0-99` retorna `206` com 100 bytes
- Uma requisição de preflight `OPTIONS` de uma origem permitida retorna `Access-Control-Expose-Headers` contendo `ETag`
- A imagem do `storage` em `compose.yaml` usa uma tag fixa (não `latest` nem `dev`)

---

### SI-03.3 — Módulo de storage (cliente S3, chaves e bootstrap do bucket)

**Description:** Encapsula todo acesso ao storage em um `StorageModule` com dois clientes S3 (interno e público), operações de multipart, URLs pré-assinadas e um bootstrap idempotente do bucket e do CORS.

**Technical actions:**

1. Criar `src/storage/storage.providers.ts` — dois providers de `S3Client` com `forcePathStyle: true`: `S3_INTERNAL_CLIENT` (endpoint `S3_ENDPOINT`, para operações do servidor) e `S3_PUBLIC_CLIENT` (endpoint `S3_PUBLIC_ENDPOINT`, usado somente para assinar URLs de navegador) (per `phase-03-videos/TD-13`, `phase-03-videos/TD-08`)
2. Criar `src/storage/storage-keys.ts` — `videoObjectKey(videoId, ext)` → `videos/{videoId}/original.{ext}` e `thumbnailObjectKey(videoId)` → `videos/{videoId}/thumbnail.jpg` (per `phase-03-videos/TD-12`)
3. Criar `src/storage/storage.service.ts` — `StorageService` com `createMultipartUpload`, `presignUploadPart`, `listParts` (paginado), `completeMultipartUpload`, `abortMultipartUpload`, `headObject`, `presignGet` (aceita `downloadFilename` para `response-content-disposition=attachment`), `presignGetInternal` (URL assinada no endpoint interno, para o `ffprobe`/`ffmpeg` do worker), `putObject` e `downloadToFile`; TTL das URLs vindo de `video.config` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-06`, `phase-03-videos/TD-08`, `phase-03-videos/TD-12`)
4. Criar `src/storage/storage-bootstrap.service.ts` — `OnApplicationBootstrap`: cria o bucket `streamtube` se não existir e aplica `PutBucketCors` (origens de `S3_CORS_ALLOWED_ORIGINS`; métodos `GET`, `PUT`, `HEAD`; expõe `ETag`, `Accept-Ranges`, `Content-Range`, `Content-Length`), idempotente em execuções repetidas (per `phase-03-videos/TD-12`)
5. Criar `src/storage/storage.module.ts` — provê e exporta `StorageService`, registra o bootstrap

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration: multipart completo, `listParts`, `headObject`, URL pré-assinada com host de `S3_PUBLIC_ENDPOINT`, download com `Content-Disposition: attachment` | `src/storage/storage.service.integration-spec.ts` |
| `StorageBootstrapService` | Integration: cria o bucket, segunda execução não falha, CORS expõe `ETag` | `src/storage/storage-bootstrap.service.integration-spec.ts` |
| `storage-keys` | Unit: formato das chaves | `src/storage/storage-keys.spec.ts` |
| `StorageModule` | Unit: compilação do módulo com os providers dos dois clientes | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.2

**Acceptance criteria:**

- Na primeira inicialização o bucket `streamtube` passa a existir; reiniciar a aplicação não gera erro nem duplica configuração
- Uma URL de `PUT` de parte gerada por `presignUploadPart` tem o host de `S3_PUBLIC_ENDPOINT` e é aceita pelo storage quando usada com esse host
- Um upload multipart finalizado por `StorageService` resulta em um objeto cujo `headObject` retorna o tamanho total enviado
- Uma URL gerada por `presignGet` com `downloadFilename` responde com o cabeçalho `Content-Disposition` contendo `attachment` e o nome do arquivo
- As chaves geradas seguem `videos/{videoId}/original.{ext}` e `videos/{videoId}/thumbnail.jpg`

---

### SI-03.4 — Entidade Video, migration e identificador público

**Description:** Cria a entidade `Video` ligada ao canal, a migration correspondente, o gerador do identificador público único de 11 caracteres e as constantes de domínio compartilhadas (tipos aceitos e parâmetros de thumbnail).

**Technical actions:**

1. Criar `src/videos/video.constants.ts` — mapa extensão → MIME dos formatos aceitos (`mp4`/`video/mp4`, `mov`/`video/quicktime`, `mkv`/`video/x-matroska`, `webm`/`video/webm`), `PUBLIC_ID_LENGTH = 11`, `THUMBNAIL_WIDTH = 1280`, `THUMBNAIL_HEIGHT = 720`, `THUMBNAIL_POSITION_RATIO = 0.1` e `PROCESSING_ATTEMPTS = 3` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07`, `phase-03-videos/TD-09`, `phase-03-videos/TD-10`)
2. Criar `src/videos/entities/video.entity.ts` — `@Entity('videos')` com as colunas, enum `VideoStatus`, relação `ManyToOne` com `Channel` e transformer numérico para `size_bytes` conforme `### Data Model → Video` (per `phase-03-videos/TD-03`)
3. Criar `src/videos/public-id.util.ts` — `generatePublicId()` que produz 11 caracteres base62 com `randomBytes` de `node:crypto`, descartando bytes fora da faixa para evitar viés de módulo (per `phase-03-videos/TD-07`)
4. Gerar a migration via `npm run migration:generate -- src/database/migrations/CreateVideos` e revisar o SQL (enum `video_status`, índice único `public_id`, índices `channel_id`, `(status, created_at)` e `(status, processing_started_at)`, `down` reversível)
5. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])`, exportando `TypeOrmModule`, e registrá-lo no `AppModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: `public_id` único, default `uploading`, FK de canal, `failure_reason` e `thumbnail_key` anuláveis, `size_bytes` como número | `src/videos/entities/video.entity.integration-spec.ts` |
| `generatePublicId` | Unit: 11 caracteres, somente `[0-9A-Za-z]`, 1000 ids sem repetição | `src/videos/public-id.util.spec.ts` |
| Migrations | Integration: `CreateVideos` aplica e reverte | `src/database/migrations.integration-spec.ts` |
| `VideosModule` | Unit: compilação do módulo | `src/videos/videos.module.spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos` com todas as colunas, o enum de status, o índice único de `public_id` e os índices de apoio
- Inserir dois vídeos com o mesmo `public_id` falha com violação de unicidade
- Um vídeo criado sem informar `status` fica com `status = uploading`
- Inserir um vídeo com `channel_id` inexistente falha com violação de chave estrangeira
- `npm run migration:revert` remove a tabela `videos` e o tipo enum sem deixar resíduos

---

### SI-03.5 — Autenticação opcional (`@OptionalAuth`)

**Description:** Permite que rotas públicas identifiquem o dono quando um token válido é enviado, sem rejeitar visitantes anônimos — necessário para a regra de leitura da TD-11 (público se `ready`, senão só o dono).

**Technical actions:**

1. Criar `src/auth/decorators/optional-auth.decorator.ts` — `@OptionalAuth()` via `SetMetadata(IS_OPTIONAL_AUTH_KEY, true)`
2. Atualizar `JwtAuthGuard`: em rotas com `@OptionalAuth()`, tentar verificar o Bearer token; se válido, anexar o payload em `request.user`; se ausente, malformado, inválido ou expirado, seguir como anônimo sem lançar `401`. Rotas sem o decorator mantêm o comportamento atual (per `phase-03-videos/TD-11`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `JwtAuthGuard` | Unit: token válido anexa o usuário, header ausente passa anônimo, token expirado/inválido passa anônimo, rota sem o decorator continua exigindo token | `src/auth/guards/jwt-auth.guard.spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- Uma rota marcada com `@OptionalAuth()` aceita requisição sem header `Authorization` sem retornar `401`
- Uma rota marcada com `@OptionalAuth()` e chamada com um token válido recebe o usuário autenticado em `request.user`
- Uma rota marcada com `@OptionalAuth()` e chamada com um token expirado ou inválido é tratada como anônima, sem `401`
- Rotas sem `@OptionalAuth()` e sem `@Public()` continuam retornando `401` sem token

---

### SI-03.6 — Iniciar upload (pré-cadastro do rascunho)

**Description:** Implementa `POST /videos/uploads`: valida a declaração do arquivo, cria o vídeo como rascunho (`uploading`) no canal do usuário, abre o multipart no storage e devolve o plano de partes — sem que nenhum byte do vídeo passe pela API.

**Route:** POST /videos/uploads
**Test Specs:** see `nestjs-project/specs/videos-upload-init.plan.md`
**Authorization:** Authenticated (dono do canal)

**Technical actions:**

1. Adicionar em `src/common/exceptions/domain.exception.ts` as exceções do `### Error Catalog`: `VideoNotFoundException`, `FileTooLargeException`, `UnsupportedVideoTypeException`, `InvalidVideoStateException`, `UploadIncompleteException`, `VideoNotReadyException`, com os `errorCode`/status exatos do catálogo (per `phase-03-videos/TD-03`, `phase-03-videos/TD-09`, `phase-03-videos/TD-11`)
2. Adicionar `findByUserId(userId)` ao `ChannelsService` e exportá-lo no `ChannelsModule`, para resolver o canal dono do vídeo a partir do `sub` do JWT (per `phase-03-videos/TD-11`)
3. Criar `src/videos/dto/init-upload.dto.ts` (`InitUploadDto`: `filename`, `mime_type`, `size_bytes`, `title` opcional com `@MaxLength(100)`) e `src/videos/dto/init-upload-response.dto.ts`, conforme `### API Contracts → POST /videos/uploads`
4. Criar `src/videos/video-uploads.service.ts` — `VideoUploadsService.initUpload(userId, dto)`: lança `FileTooLargeException` acima de `VIDEO_MAX_SIZE_BYTES`; lança `UnsupportedVideoTypeException` para extensão/MIME fora da lista ou divergentes entre si; usa o nome do arquivo sem extensão quando `title` não vem; gera `public_id` com retry em violação de unicidade; cria o `Video` e abre o multipart com a chave `videos/{id}/original.{ext}`, persistindo `upload_id` (se a abertura do multipart falhar, remove o rascunho); devolve `part_size_bytes` e `total_parts = ceil(size_bytes / part_size_bytes)` (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`, `phase-03-videos/TD-07`, `phase-03-videos/TD-09`, `phase-03-videos/TD-12`)
5. Criar `src/videos/videos.controller.ts` — `VideosController` com prefixo `videos` e `@Post('uploads')` retornando `201`; importar `StorageModule` e `ChannelsModule` em `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.initUpload` | Unit: limite de tamanho, tipo/extensão, título padrão, retry de `public_id`, limpeza do rascunho quando o multipart falha (repositório e storage mockados) | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService.initUpload` | Integration: rascunho persistido com `upload_id`, canal correto, multipart realmente aberto no storage | `src/videos/video-uploads.service.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: retorna o canal do usuário e `null` para usuário sem canal | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** SI-03.3, SI-03.4

**Acceptance criteria:**

- `POST /videos/uploads` autenticado com `filename: "aula 1.mp4"`, `mime_type: "video/mp4"` e `size_bytes: 1048576` retorna `201` com `public_id` de 11 caracteres, `title: "aula 1"`, `status: "uploading"`, `part_size_bytes: 67108864` e `total_parts: 1`
- `POST /videos/uploads` com `size_bytes: 10737418241` retorna `413` com `FILE_TOO_LARGE`
- `POST /videos/uploads` com `size_bytes: 10737418240` é aceito e retorna `total_parts: 160`
- `POST /videos/uploads` com `mime_type: "video/avi"` ou extensão `.avi` retorna `415` com `UNSUPPORTED_VIDEO_TYPE`
- `POST /videos/uploads` com `mime_type: "video/webm"` e `filename: "a.mp4"` retorna `415` com `UNSUPPORTED_VIDEO_TYPE`
- `POST /videos/uploads` com `title` de 101 caracteres retorna `400` com `VALIDATION_ERROR`
- `POST /videos/uploads` sem `Authorization` retorna `401`
- Após o `201`, existe uma linha em `videos` com `status = uploading`, vinculada ao canal do usuário

---

### SI-03.7 — URLs pré-assinadas de partes e retomada

**Description:** Implementa as rotas que entregam ao navegador as URLs de `PUT` por parte e que listam as partes já gravadas, permitindo envio paralelo e retomada de uploads interrompidos.

**Route:** POST /videos/:publicId/upload/parts, GET /videos/:publicId/upload/parts
**Test Specs:** see `nestjs-project/specs/videos-upload-parts.plan.md`
**Authorization:** Authenticated (dono do vídeo)

**Technical actions:**

1. Criar `src/videos/videos.service.ts` — `VideosService.findOwnedOrFail(userId, publicId)`: resolve o canal do usuário e busca o vídeo por `public_id` + `channel_id`; `publicId` malformado, inexistente ou de outro canal lançam `VideoNotFoundException` (per `phase-03-videos/TD-11`)
2. Criar `src/videos/dto/presign-parts.dto.ts` — `PresignPartsDto` com `part_numbers` (`@IsInt({ each })`, `@Min(1, { each })`, `@ArrayUnique`, `@ArrayMinSize(1)`, `@ArrayMaxSize(100)`) e os DTOs de resposta de `### API Contracts`
3. Adicionar a `VideoUploadsService` os métodos `presignParts(userId, publicId, dto)` — exige `status = uploading` (senão `InvalidVideoStateException`), rejeita números acima de `total_parts` e assina um `PUT` por parte via `StorageService.presignUploadPart` — e `listUploadedParts(userId, publicId)` via `StorageService.listParts` (per `phase-03-videos/TD-02`)
4. Adicionar a `VideosController` `@Post(':publicId/upload/parts')` (retorna `200`) e `@Get(':publicId/upload/parts')`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.findOwnedOrFail` | Integration: dono, não-dono, inexistente e `publicId` malformado | `src/videos/videos.service.integration-spec.ts` |
| `VideoUploadsService.presignParts` | Unit: estado inválido, número fora de `total_parts`, uma URL por parte (storage mockado) | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` (partes) | Integration: `PUT` de uma parte na URL assinada e `listUploadedParts` refletindo a parte enviada | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.6

**Acceptance criteria:**

- `POST /videos/{publicId}/upload/parts` com `part_numbers: [1]` pelo dono retorna `200` com uma URL para a parte `1` e `expires_in: 3600`
- Um `PUT` de bytes na URL retornada devolve um cabeçalho `ETag` e a parte passa a constar em `GET /videos/{publicId}/upload/parts` com seu `size_bytes` e `etag`
- `POST /videos/{publicId}/upload/parts` com `part_numbers: [2]` em um vídeo de `total_parts: 1` retorna `400` com `VALIDATION_ERROR`
- `POST /videos/{publicId}/upload/parts` com `part_numbers` repetidos ou vazio retorna `400` com `VALIDATION_ERROR`
- As duas rotas, chamadas por outro usuário autenticado ou com `publicId` inexistente, retornam `404` com `VIDEO_NOT_FOUND`
- As duas rotas, chamadas em um vídeo que não está em `uploading`, retornam `409` com `INVALID_VIDEO_STATE`
- As duas rotas sem `Authorization` retornam `401`

---

### SI-03.8 — Módulo de fila e producer do job de processamento

**Description:** Cria o `QueueModule` (conexão BullMQ com o Redis do Compose, fila `video-processing`) e o producer que enfileira o processamento de forma idempotente, conforme o contrato `video.process`.

**Technical actions:**

1. Criar `src/queue/queue.constants.ts` — `VIDEO_QUEUE = 'video-processing'`, `PROCESS_VIDEO_JOB = 'process-video'`, `REAP_VIDEOS_JOB = 'reap-stale-videos'`, `REAPER_SCHEDULER_ID = 'video-reaper'` e as opções de retry (`attempts: 3`, `backoff: { type: 'exponential', delay: 1000 }`) (per `phase-03-videos/TD-03`, `phase-03-videos/TD-04`)
2. Criar `src/queue/video-job.types.ts` — `VideoProcessingJobData = { videoId: string }`
3. Criar `src/queue/queue.module.ts` — `BullModule.forRootAsync` lendo `queue.config` (`connection.host`/`port`, host `redis`) e `BullModule.registerQueue({ name: VIDEO_QUEUE })`, exportando `BullModule` e o producer (per `phase-03-videos/TD-04`)
4. Criar `src/queue/video-queue.producer.ts` — `VideoQueueProducer.enqueueProcessing(videoId)` com `jobId = videoId`, `removeOnComplete: true` e `removeOnFail` com retenção de 7 dias, e `hasActiveJob(videoId)` (job existente em `waiting`, `active` ou `delayed`) (per `phase-03-videos/TD-04`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoQueueProducer` | Integration (Redis real do Compose): job criado com `jobId = videoId` e opções de retry, segundo enqueue do mesmo vídeo não duplica, `hasActiveJob` | `src/queue/video-queue.producer.integration-spec.ts` |
| `QueueModule` | Unit: compilação do módulo com `BullModule.registerQueue()` | `src/queue/queue.module.spec.ts` |

**Dependencies:** SI-03.1, SI-03.2

**Acceptance criteria:**

- Enfileirar o processamento de um vídeo cria no Redis exatamente um job `process-video` com `jobId` igual ao `videoId` e payload `{ videoId }`
- Enfileirar duas vezes seguidas o mesmo `videoId` mantém um único job na fila
- O job criado tem `attempts = 3` e `backoff` exponencial de 1000 ms
- `hasActiveJob` retorna `true` para um vídeo com job aguardando e `false` para um vídeo sem job

---

### SI-03.9 — Concluir e abortar upload

**Description:** Implementa a confirmação de término verificada pelo servidor (`ListParts` + `HeadObject`), a transição para `processing` com enfileiramento e o cancelamento do upload.

**Route:** POST /videos/:publicId/upload/complete, DELETE /videos/:publicId/upload
**Test Specs:** see `nestjs-project/specs/videos-upload-complete.plan.md`
**Authorization:** Authenticated (dono do vídeo)

**Technical actions:**

1. Criar `src/videos/dto/complete-upload.dto.ts` — `CompleteUploadDto` com `parts` (`@ValidateNested({ each })`, `@Type`, `@ArrayMinSize(1)`, `@ArrayMaxSize(10000)`) de `{ part_number, etag }` e o DTO de resposta `{ public_id, status }`
2. Adicionar a `VideoUploadsService.completeUpload(userId, publicId, dto)`: exige `status = uploading`; confere via `StorageService.listParts` que números e `ETag`s batem com os enviados, que a quantidade é igual a `total_parts` e que a soma dos tamanhos é `size_bytes` (senão `UploadIncompleteException`, mantendo o vídeo em `uploading`); chama `completeMultipartUpload` e confirma o tamanho final com `headObject`; transiciona de forma condicional (`UPDATE ... WHERE status = 'uploading'`) para `processing`, grava `processing_started_at` e limpa `upload_id`; só então enfileira via `VideoQueueProducer` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-04`)
3. Adicionar `VideoUploadsService.abortUpload(userId, publicId)`: exige `uploading`, aborta o multipart no storage e remove o rascunho (per `phase-03-videos/TD-03`)
4. Adicionar a `VideosController` `@Post(':publicId/upload/complete')` (retorna `202`) e `@Delete(':publicId/upload')` (retorna `204`); importar `QueueModule` em `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoUploadsService.completeUpload` / `abortUpload` | Unit: partes divergentes, contagem/soma incorretas, estado inválido, ordem verificação → complete → update → enqueue (storage/fila mockados) | `src/videos/video-uploads.service.spec.ts` |
| `VideoUploadsService` (conclusão) | Integration (Postgres, storage e Redis reais): fluxo parte → complete → `processing` + job; partes faltando mantêm `uploading`; abort remove multipart e linha; dois `complete` concorrentes resultam em um sucesso e um `INVALID_VIDEO_STATE` | `src/videos/video-uploads.service.integration-spec.ts` |

**Dependencies:** SI-03.7, SI-03.8

**Acceptance criteria:**

- `POST /videos/{publicId}/upload/complete` com todas as partes enviadas e `ETag`s corretos retorna `202` com `status: "processing"` e o vídeo passa a ter `processing_started_at` preenchido
- Após o `202`, existe um job `process-video` na fila com `jobId` igual ao id interno do vídeo
- `POST /videos/{publicId}/upload/complete` com partes faltando ou `ETag` incorreto retorna `422` com `UPLOAD_INCOMPLETE` e o vídeo permanece em `uploading`
- Duas chamadas simultâneas de `complete` para o mesmo vídeo resultam em um `202` e um `409` com `INVALID_VIDEO_STATE`, e apenas um job na fila
- `POST /videos/{publicId}/upload/complete` em um vídeo já em `processing` retorna `409` com `INVALID_VIDEO_STATE`
- `DELETE /videos/{publicId}/upload` pelo dono retorna `204`, o rascunho deixa de existir e o multipart é abortado no storage
- As duas rotas por outro usuário autenticado ou com `publicId` inexistente retornam `404` com `VIDEO_NOT_FOUND`
- As duas rotas sem `Authorization` retornam `401`

---

### SI-03.10 — Serviços de mídia (ffprobe e thumbnail)

**Description:** Encapsula `ffprobe` e `ffmpeg` em serviços testáveis: extração de metadados, validação do contêiner e geração do frame de thumbnail, sem biblioteca-wrapper.

**Technical actions:**

1. Criar `src/media/process-runner.ts` — `runProcess(command, args, { timeoutMs })` baseado em `child_process.spawn` sem shell (argumentos em array), capturando `stdout`/`stderr` e rejeitando em código de saída diferente de zero ou timeout (per `phase-03-videos/TD-06`)
2. Criar `src/media/media-probe.service.ts` — `MediaProbeService.probe(input)` executa `ffprobe -v error -print_format json -show_format -show_streams` sobre uma URL pré-assinada (leitura por `Range`) ou caminho local e devolve `{ durationSeconds, width, height, formatName, videoCodec, audioCodec, bitRate, frameRate }`; falha de leitura → `MediaProbeError('PROBE_FAILED')`, ausência de stream de vídeo → `MediaProbeError('NO_VIDEO_STREAM')` (per `phase-03-videos/TD-06`, `phase-03-videos/TD-09`)
3. Criar `src/media/container-validator.ts` — `assertAllowedContainer(formatName)` que mapeia o `format_name` do ffprobe (`mov,mp4,m4a,3gp,3g2,mj2`, `matroska,webm`) para os formatos aceitos e lança `MediaProbeError('UNSUPPORTED_CONTAINER')` caso contrário (per `phase-03-videos/TD-09`)
4. Criar `src/media/thumbnail.service.ts` — `ThumbnailService.extractFrame(input, durationSeconds, outputPath)` executa `ffmpeg -ss {duration × THUMBNAIL_POSITION_RATIO}` extraindo um frame JPEG redimensionado para `THUMBNAIL_WIDTH × THUMBNAIL_HEIGHT` (per `phase-03-videos/TD-10`)
5. Criar `src/media/media.module.ts` exportando os serviços e o helper de testes `src/test/media-fixtures.ts` que gera um MP4 pequeno com `ffmpeg -f lavfi` (nenhum vídeo grande é versionado)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `runProcess` | Unit: sucesso, código de saída ≠ 0, timeout, argumentos sem interpretação de shell | `src/media/process-runner.spec.ts` |
| `MediaProbeService` | Integration (ffprobe real): metadados de um MP4 gerado, arquivo não-vídeo → `PROBE_FAILED`, arquivo só de áudio → `NO_VIDEO_STREAM` | `src/media/media-probe.service.integration-spec.ts` |
| `assertAllowedContainer` | Unit: `mp4`/`mov`/`matroska`/`webm` aceitos, `avi` rejeitado | `src/media/container-validator.spec.ts` |
| `ThumbnailService` | Integration (ffmpeg real): JPEG gerado com 1280×720 a partir de um MP4 de 10 s | `src/media/thumbnail.service.integration-spec.ts` |

**Dependencies:** SI-03.2, SI-03.4

**Acceptance criteria:**

- `probe` de um MP4 de 10 s retorna `durationSeconds` próximo de `10`, `width`, `height` e codecs preenchidos
- `probe` de um arquivo de texto retorna o erro `PROBE_FAILED`
- `probe` de um arquivo apenas de áudio retorna o erro `NO_VIDEO_STREAM`
- `assertAllowedContainer('avi')` lança `UNSUPPORTED_CONTAINER`
- `extractFrame` produz um arquivo JPEG de 1280×720 colhido a 10% da duração do vídeo

---

### SI-03.11 — Orquestração do processamento do vídeo

**Description:** Implementa o caso de uso do worker: do vídeo em `processing` ao vídeo `ready` (metadados, thumbnail, status), com classificação de falhas permanentes e transitórias e idempotência para reentregas da fila.

**Technical actions:**

1. Criar `src/videos/processing/video-processing.errors.ts` — `VideoProcessingError(reason, retryable)` com os motivos do `### Error Catalog` (`PROBE_FAILED`, `NO_VIDEO_STREAM`, `UNSUPPORTED_CONTAINER`, `THUMBNAIL_FAILED`, `SIZE_MISMATCH`, `RETRIES_EXHAUSTED`) (per `phase-03-videos/TD-03`)
2. Criar `src/videos/processing/video-processing.service.ts` — `VideoProcessingService.process(videoId)`: ignora vídeo inexistente ou já `ready`; confere via `headObject` que o tamanho do objeto é `size_bytes` (`SIZE_MISMATCH`); executa `probe` sobre a URL pré-assinada interna e, se a leitura remota falhar, repete com `downloadToFile` em diretório temporário; valida o contêiner; extrai o thumbnail, grava `videos/{id}/thumbnail.jpg` no storage e atualiza em uma única escrita `duration_seconds`, `width`, `height`, `metadata`, `thumbnail_key`, `status = ready` e `failure_reason = null`; remove arquivos temporários em `finally` (per `phase-03-videos/TD-06`, `phase-03-videos/TD-09`, `phase-03-videos/TD-10`, `phase-03-videos/TD-12`)
3. Adicionar `VideoProcessingService.markFailed(videoId, reason)` — grava `status = failed` e `failure_reason` apenas se o vídeo ainda estiver em `processing`, mantendo o objeto original no storage (per `phase-03-videos/TD-03`)
4. Classificação de erros em `process`: falhas permanentes (`NO_VIDEO_STREAM`, `UNSUPPORTED_CONTAINER`, `SIZE_MISMATCH`, arquivo ilegível mesmo após o fallback de download) marcam `failed` imediatamente e lançam `UnrecoverableError` do BullMQ para não consumir tentativas; falhas transitórias (rede, storage indisponível) são relançadas para o retry com backoff (per `phase-03-videos/TD-04`)
5. Criar `src/videos/processing/video-processing.module.ts` — importa `StorageModule`, `MediaModule` e `TypeOrmModule.forFeature([Video])`, exporta o serviço

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: ignora `ready`/inexistente, classificação permanente × transitória, `markFailed` só em `processing` (mídia/storage mockados) | `src/videos/processing/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration (Postgres, storage e ffmpeg reais): MP4 gerado vira `ready` com duração, dimensões e thumbnail JPEG no storage; arquivo inválido vira `failed` com `PROBE_FAILED`; reprocessar um `ready` é no-op | `src/videos/processing/video-processing.service.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilação do módulo | `src/videos/processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.3, SI-03.4, SI-03.10

**Acceptance criteria:**

- Processar um vídeo `processing` com MP4 válido o deixa em `ready` com `duration_seconds`, `width`, `height` e `metadata` preenchidos e `thumbnail_key = videos/{id}/thumbnail.jpg`
- O objeto `videos/{id}/thumbnail.jpg` existe no storage após o processamento
- Processar um objeto que não é vídeo deixa o vídeo em `failed` com `failure_reason = PROBE_FAILED`, sem apagar o objeto original
- Processar um vídeo cujo objeto tem tamanho diferente de `size_bytes` o deixa em `failed` com `failure_reason = SIZE_MISMATCH`
- Processar duas vezes o mesmo vídeo `ready` não altera seus dados nem reescreve o thumbnail
- Uma falha transitória de storage não altera o status do vídeo (continua `processing`) e o erro é propagado para a fila

---

### SI-03.12 — Entrypoint e container do worker

**Description:** Cria o segundo entrypoint `worker.ts` (contexto de aplicação sem HTTP), o container `worker` no Compose com FFmpeg e o `VideoProcessor` que consome a fila `video-processing`.

**Technical actions:**

1. Extrair a configuração `TypeOrmModule.forRootAsync` do `AppModule` para `src/database/database.module.ts` (`DatabaseModule`) e importá-lo no `AppModule`, evitando duplicar a conexão no worker; comportamento da API inalterado (per `phase-01-configuracao-base/TD-03`)
2. Criar `src/worker.module.ts` — `WorkerModule` com o mesmo `ConfigModule.forRoot` (load + validação Joi), `DatabaseModule`, `QueueModule` e `VideoProcessingModule`; criar `src/worker.ts` com `NestFactory.createApplicationContext(WorkerModule)` e `enableShutdownHooks()`; adicionar os scripts `start:worker` e `start:worker:prod` ao `package.json` (per `phase-03-videos/TD-05`)
3. Criar `src/videos/processing/video.processor.ts` — `@Processor(VIDEO_QUEUE, { concurrency: 2 })` estendendo `WorkerHost`; `process(job)` despacha por `job.name` (`process-video` → `VideoProcessingService.process`; nome desconhecido → erro) e `@OnWorkerEvent('failed')` chama `markFailed(videoId, 'RETRIES_EXHAUSTED')` somente quando `attemptsMade >= opts.attempts` e o vídeo ainda não foi marcado (per `phase-03-videos/TD-03`, `phase-03-videos/TD-04`)
4. Adicionar o serviço `worker` em `compose.yaml` — mesma imagem/volume do `nestjs-api` (FFmpeg incluso), `command: npm run start:worker`, `restart: on-failure`, dependendo de `db`, `redis` e `storage` saudáveis (per `phase-03-videos/TD-05`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessor` | Unit: despacho por nome do job, nome desconhecido, `failed` na última tentativa marca o vídeo e em tentativas intermediárias não | `src/videos/processing/video.processor.spec.ts` |
| `VideoProcessor` + fila | Integration (Redis, Postgres, storage e ffmpeg reais): job `process-video` enfileirado leva o vídeo a `ready`; arquivo inválido esgota o retry e termina `failed` | `src/videos/processing/video.processor.integration-spec.ts` |
| `WorkerModule` | Unit: compilação do módulo com `BullModule`, `DatabaseModule` e `VideoProcessingModule` | `src/worker.module.spec.ts` |

**Dependencies:** SI-03.8, SI-03.11

**Acceptance criteria:**

- `docker compose up -d worker` mantém o serviço `worker` em execução, sem abrir porta HTTP
- Um job `process-video` enfileirado para um vídeo `processing` com MP4 válido leva o vídeo a `ready` sem que a API esteja em execução
- Um job cujo arquivo é inválido deixa o vídeo `failed` com `failure_reason` preenchido
- Um job que falha de forma transitória é tentado até 3 vezes e, esgotadas as tentativas, o vídeo termina `failed` com `RETRIES_EXHAUSTED`
- Parar o container `worker` (`SIGTERM`) encerra o processo sem erro e sem perder o job em andamento
- A API continua subindo e respondendo `GET /` com `200` após a extração do `DatabaseModule`

---

### SI-03.13 — Consulta pública do vídeo (`GET /videos/:publicId`)

**Description:** Expõe o recurso de vídeo pela URL única, aplicando a regra de acesso da TD-11: qualquer pessoa vê vídeos `ready`; qualquer outro status só é visível ao dono, com `404` para os demais.

**Route:** GET /videos/:publicId
**Test Specs:** see `nestjs-project/specs/videos-detail.plan.md`
**Authorization:** Anonymous (somente `ready`) / Owner (qualquer status)

**Technical actions:**

1. Adicionar a `VideosService` o método `findReadableOrFail(requester, publicId)`: carrega o vídeo com o canal; se `status = ready` devolve para qualquer requisitante; caso contrário devolve apenas se `requester` for o dono, senão lança `VideoNotFoundException` (per `phase-03-videos/TD-11`)
2. Criar `src/videos/dto/video-response.dto.ts` e o mapper correspondente — campos de `### API Contracts → GET /videos/:publicId`, com `failure_reason` preenchido somente para o dono e `channel: { nickname, name }`
3. Adicionar a `VideosController` `@Get(':publicId')` com `@OptionalAuth()`, usando `@CurrentUser()` (que pode ser `undefined`) para identificar o dono

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.findReadableOrFail` | Unit: matriz status × requisitante (anônimo, outro usuário, dono) com repositório mockado | `src/videos/videos.service.spec.ts` |
| `VideosService.findReadableOrFail` | Integration: consulta com join de canal e regra de visibilidade contra o banco real | `src/videos/videos.service.integration-spec.ts` |

**Dependencies:** SI-03.5, SI-03.7

**Acceptance criteria:**

- `GET /videos/{publicId}` sem `Authorization` para um vídeo `ready` retorna `200` com `public_id`, `title`, `status: "ready"`, `duration_seconds`, `width`, `height`, `size_bytes`, `mime_type`, `channel` e `created_at`
- `GET /videos/{publicId}` sem `Authorization` para um vídeo `processing` retorna `404` com `VIDEO_NOT_FOUND`
- `GET /videos/{publicId}` pelo dono para um vídeo `processing` retorna `200` com `status: "processing"`
- `GET /videos/{publicId}` pelo dono para um vídeo `failed` retorna `200` com `failure_reason` preenchido; para um vídeo `ready` o `failure_reason` é `null`
- `GET /videos/{publicId}` por outro usuário autenticado para um vídeo `uploading` retorna `404` com `VIDEO_NOT_FOUND`
- `GET /videos/{publicId}` com token expirado para um vídeo `ready` retorna `200` (tratado como anônimo)
- `GET /videos/abc` (identificador malformado) retorna `404` com `VIDEO_NOT_FOUND`

---

### SI-03.14 — URLs de streaming, download e thumbnail

**Description:** Entrega o conteúdo por URLs pré-assinadas de curta duração — o tráfego pesado vai direto ao storage e o streaming usa `Range` sem baixar o arquivo inteiro — mantendo a autorização por requisição.

**Route:** GET /videos/:publicId/stream, GET /videos/:publicId/download, GET /videos/:publicId/thumbnail
**Test Specs:** see `nestjs-project/specs/videos-delivery.plan.md`
**Authorization:** Anonymous (somente `ready`) / Owner (qualquer status, `409` se não `ready`)

**Technical actions:**

1. Criar `src/videos/content-disposition.util.ts` — monta `attachment; filename="{ascii}"; filename*=UTF-8''{percent-encoded}` a partir do `original_filename`, removendo caracteres de controle, aspas e separadores de caminho (per `phase-03-videos/TD-08`)
2. Criar `src/videos/video-delivery.service.ts` — `VideoDeliveryService.getStreamUrl/getDownloadUrl/getThumbnailUrl(requester, publicId)`: usa `VideosService.findReadableOrFail`; se o vídeo não estiver `ready` (visível só ao dono) lança `VideoNotReadyException`; assina via `StorageService.presignGet` contra `S3_PUBLIC_ENDPOINT` com TTL de 1 hora, usando `response-content-disposition` no download (per `phase-03-videos/TD-08`, `phase-03-videos/TD-11`, `phase-03-videos/TD-12`)
3. Criar `src/videos/dto/delivery-url-response.dto.ts` — `{ url, expires_in }`
4. Adicionar a `VideosController` `@Get(':publicId/stream')`, `@Get(':publicId/download')` e `@Get(':publicId/thumbnail')`, todas com `@OptionalAuth()`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoDeliveryService` | Unit: `ready` × não-`ready`, dono × não-dono, escolha da chave (original × thumbnail), uso de `downloadFilename` no download | `src/videos/video-delivery.service.spec.ts` |
| `VideoDeliveryService` | Integration (storage real, `S3_PUBLIC_ENDPOINT` apontando para o host `storage` no ambiente de teste): URL de stream devolve `206` com `Range`, URL de download devolve `Content-Disposition: attachment`, URL de thumbnail devolve `image/jpeg` | `src/videos/video-delivery.service.integration-spec.ts` |
| `buildContentDisposition` | Unit: nome com acentos, aspas, barras e caracteres de controle | `src/videos/content-disposition.util.spec.ts` |

**Dependencies:** SI-03.3, SI-03.13

**Acceptance criteria:**

- `GET /videos/{publicId}/stream` sem `Authorization` para um vídeo `ready` retorna `200` com `url` e `expires_in: 3600`
- Um `GET` com `Range: bytes=0-1023` na `url` de stream retorna `206` com 1024 bytes, sem baixar o arquivo completo
- `GET /videos/{publicId}/download` retorna uma `url` cuja resposta traz `Content-Disposition` com `attachment` e o nome original do arquivo
- `GET /videos/{publicId}/thumbnail` retorna uma `url` que serve um JPEG
- As três rotas sem `Authorization` para um vídeo `processing` retornam `404` com `VIDEO_NOT_FOUND`
- As três rotas pelo dono para um vídeo `processing` retornam `409` com `VIDEO_NOT_READY`
- As três rotas para `publicId` inexistente retornam `404` com `VIDEO_NOT_FOUND`

---

### SI-03.15 — Reaper de uploads abandonados e processamentos travados

**Description:** Adiciona o job repetível do worker que, a cada 15 minutos, aborta uploads `uploading` com mais de 24 horas e reenfileira vídeos `processing` há mais de 1 hora sem job ativo.

**Technical actions:**

1. Criar `src/videos/processing/video-reaper.service.ts` — `VideoReaperService.reapStaleUploads()`: seleciona vídeos `uploading` com `created_at` anterior a `VIDEO_UPLOAD_EXPIRATION_HOURS`, chama `abortMultipartUpload` (tolerando upload inexistente no storage) e marca `failed` com `failure_reason = UPLOAD_EXPIRED` e `upload_id = null` (per `phase-03-videos/TD-03`)
2. Adicionar `VideoReaperService.reapStuckProcessing()`: seleciona vídeos `processing` com `processing_started_at` anterior a `VIDEO_PROCESSING_TIMEOUT_HOURS` e sem `hasActiveJob`, reenfileira via `VideoQueueProducer` e renova `processing_started_at` para não reenfileirar a cada execução (per `phase-03-videos/TD-03`, `phase-03-videos/TD-04`)
3. Adicionar `VideoReaperService.run()` que executa as duas rotinas isolando falhas por vídeo (um erro não interrompe o lote) e registra as contagens em log
4. Criar `src/videos/processing/reaper.scheduler.ts` — `OnApplicationBootstrap` que chama `queue.upsertJobScheduler(REAPER_SCHEDULER_ID, { every: VIDEO_REAPER_INTERVAL_MINUTES × 60000 }, { name: REAP_VIDEOS_JOB })`, idempotente a cada boot do worker; registrar o scheduler e o reaper em `VideoProcessingModule` (per `phase-03-videos/TD-03`)
5. Atualizar `VideoProcessor.process` para despachar `reap-stale-videos` → `VideoReaperService.run()`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoReaperService` | Integration (Postgres, storage e Redis reais, linhas com datas retroativas): aborta uploads vencidos, preserva os recentes, reenfileira `processing` travado sem job, não reenfileira com job ativo, erro em um vídeo não interrompe os demais | `src/videos/processing/video-reaper.service.integration-spec.ts` |
| `ReaperScheduler` | Integration (Redis real): dois boots consecutivos deixam um único scheduler com intervalo de 15 minutos | `src/videos/processing/reaper.scheduler.integration-spec.ts` |
| `VideoProcessor` | Unit: despacho de `reap-stale-videos` (extensão do spec existente) | `src/videos/processing/video.processor.spec.ts` |

**Dependencies:** SI-03.9, SI-03.12

**Acceptance criteria:**

- Um vídeo `uploading` criado há mais de 24 horas passa a `failed` com `failure_reason = UPLOAD_EXPIRED` após uma execução do reaper, e seu multipart deixa de existir no storage
- Um vídeo `uploading` criado há menos de 24 horas permanece inalterado
- Um vídeo `processing` há mais de 1 hora sem job na fila é reenfileirado (um job `process-video` passa a existir) e seu `processing_started_at` é renovado
- Um vídeo `processing` há mais de 1 hora que já possui job ativo não é reenfileirado
- Subir o worker duas vezes mantém um único job scheduler `video-reaper` no Redis, com intervalo de 15 minutos

---

### SI-03.16 — Contrato OpenAPI e fluxo ponta a ponta

**Description:** Documenta as rotas de vídeo no OpenAPI (contrato que o frontend das próximas fases consome) e valida o fluxo completo — upload multipart direto ao storage, fila, worker, streaming e download — com serviços reais do Compose.

**Technical actions:**

1. Anotar `VideosController` e os DTOs com `@ApiTags('videos')`, `@ApiBearerAuth()` nas rotas autenticadas, `@ApiOperation`, `@ApiResponse` e o envelope de erro de `src/common/openapi/api-error-envelope.dto.ts` para cada código do `### Error Catalog`, seguindo o padrão da Fase 02 (per `openapi-docs-nestjs/TD-01`)
2. Regenerar o contrato com `npm run openapi:export` e versionar o `openapi.json` atualizado, contendo as 9 rotas de `### API Contracts` (per `openapi-docs-nestjs/TD-02`, `next-frontend-openapi-typing/TD-02`)
3. Criar `test/videos.e2e-spec.ts` — sobe o `AppModule` e o `WorkerModule` no mesmo processo de teste, gera um MP4 pequeno com `ffmpeg -f lavfi`, e percorre: registro/login → `POST /videos/uploads` → `POST .../upload/parts` → `PUT` da parte na URL assinada → `POST .../upload/complete` → espera até `ready` → `GET /videos/:publicId` → stream com `Range` (`206`) → download (`attachment`) → thumbnail (JPEG); o limite de 10 GiB é exercitado apenas pelo `size_bytes` declarado, sem arquivo grande (per `phase-03-videos/TD-09`)
4. Adicionar ao mesmo arquivo os cenários de acesso: visitante e outro usuário recebem `404` para um vídeo `processing`, o dono recebe `200`/`409`, e uma requisição sem token recebe `401` nas rotas de escrita (per `phase-03-videos/TD-11`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Fluxo completo de vídeos (API + fila + worker + storage) | E2E: upload → processamento → streaming/download/thumbnail e matriz de acesso | `test/videos.e2e-spec.ts` |
| `openapi.json` exportado | Integration: contém as 9 rotas de vídeos e os esquemas de resposta | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.14, SI-03.15

**Acceptance criteria:**

- `openapi.json` lista `POST /videos/uploads`, `POST /videos/{publicId}/upload/parts`, `GET /videos/{publicId}/upload/parts`, `POST /videos/{publicId}/upload/complete`, `DELETE /videos/{publicId}/upload`, `GET /videos/{publicId}`, `GET /videos/{publicId}/stream`, `GET /videos/{publicId}/download` e `GET /videos/{publicId}/thumbnail`, com as rotas de escrita marcadas como autenticadas
- Um MP4 enviado pelo fluxo completo termina `ready` e `GET /videos/{publicId}` anônimo retorna duração e dimensões
- A `url` de `stream` aceita `Range: bytes=0-1023` e responde `206`
- A `url` de `download` responde com `Content-Disposition: attachment`
- Um vídeo `processing` retorna `404` para visitante e para outro usuário e `200` para o dono

---

### SI-03.17 — Documentação operacional e `CLAUDE.md`

**Description:** Atualiza a documentação do projeto para refletir o que a fase entrega — serviços do Compose, worker, fila, storage, variáveis e a exceção do `S3_PUBLIC_ENDPOINT` — conferindo cada arquivo e comportamento citado contra o código real.

**Technical actions:**

1. Atualizar `nestjs-project/CLAUDE.md` — serviços `storage`, `redis` e `worker`, variáveis `S3_*`/`REDIS_*`/`VIDEO_*`, comandos (`start:worker`, `docker compose up -d worker`), verificações de prontidão de Redis (`redis-cli ping`) e do storage, módulos `videos`, `storage`, `queue`, `media`, o fluxo upload → fila → worker e a configuração de `S3_PUBLIC_ENDPOINT=http://storage:8333` nos testes de integração/e2e
2. Atualizar o `CLAUDE.md` da raiz — remover "TBD" da fila (BullMQ + Redis), registrar o storage escolhido (SeaweedFS, ou Garage se o plano B da SI-03.2 foi acionado), o worker e a exceção documentada à regra "nunca `localhost`": `S3_PUBLIC_ENDPOINT` precisa ser acessível pelo navegador porque a assinatura inclui o host (per `phase-03-videos/TD-08`)
3. Atualizar `docs/diagrams/software-arch.mermaid` — fila (BullMQ/Redis) deixa de ser "TBD" e o fluxo "API assina, navegador envia" substitui "API → Storage: Uploads" (per `phase-03-videos/TD-02`)
4. Conferir cada arquivo, rota, script e variável citados nos três documentos contra o código (`Grep`/`Glob`) e corrigir divergências

**Tests:**

_(empty — documentação; a verificação é a conferência contra o código descrita na ação 4)_

**Dependencies:** SI-03.16

**Acceptance criteria:**

- Cada caminho de arquivo, rota, script `npm` e variável de ambiente citados em `CLAUDE.md` existe no código
- O `CLAUDE.md` da raiz não contém mais "Message Queue (TBD)" e documenta a exceção do `S3_PUBLIC_ENDPOINT` à regra de `localhost`
- `docs/diagrams/software-arch.mermaid` mostra Redis/BullMQ como fila e o upload direto navegador → storage

---

## Technical Specifications

### Data Model

#### Video

Table `videos` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-07`, `phase-03-videos/TD-09`, `phase-03-videos/TD-12`).

| Field | Type | Constraints |
|-------|------|-------------|
| id | uuid | PK, generated (internal; never exposed in URLs) |
| public_id | varchar(11) | unique, not null — 11-character base62 identifier (per `phase-03-videos/TD-07`) |
| channel_id | uuid | FK → channels.id, not null |
| title | varchar(100) | not null — default = file name without extension (per `phase-03-videos/TD-03`) |
| original_filename | varchar(255) | not null |
| mime_type | varchar(100) | not null — one of `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm` (per `phase-03-videos/TD-09`) |
| size_bytes | bigint | not null — declared size, max 10,737,418,240 (10 GiB) (per `phase-03-videos/TD-09`); TypeORM returns `bigint` as string, so the entity column uses a numeric transformer |
| status | enum | not null, default `uploading` — `uploading`, `processing`, `ready`, `failed` (per `phase-03-videos/TD-03`) |
| failure_reason | text | nullable — set only when `status = failed` (per `phase-03-videos/TD-03`) |
| storage_key | varchar(255) | not null — `videos/{id}/original.{ext}` (per `phase-03-videos/TD-12`) |
| thumbnail_key | varchar(255) | nullable — `videos/{id}/thumbnail.jpg`, set by the worker (per `phase-03-videos/TD-12`) |
| upload_id | varchar(255) | nullable — S3 multipart `UploadId`; cleared when the upload is completed or aborted |
| duration_seconds | double precision | nullable — set by the worker from `ffprobe` (per `phase-03-videos/TD-06`) |
| width | integer | nullable — video stream width, set by the worker |
| height | integer | nullable — video stream height, set by the worker |
| metadata | jsonb | nullable — remaining `ffprobe` fields persisted by the worker: `format_name`, `video_codec`, `audio_codec`, `bit_rate`, `frame_rate` |
| processing_started_at | timestamptz | nullable — set when the video enters `processing`; used by the reaper (per `phase-03-videos/TD-03`) |
| created_at | timestamptz | default now() |
| updated_at | timestamptz | default now(), updated on write |

**Relations:** `Video` many-to-one `Channel` via `channel_id` (a channel has many videos).
**Indexes:** unique on `public_id`; index on `channel_id`; composite index on `(status, created_at)` for the reaper's stale-upload query; composite index on `(status, processing_started_at)` for the stuck-processing query.

_Detail note: which `ffprobe` fields are persisted (columns vs `metadata`) is a Data Model decision, not a TD — `duration_seconds`, `width` and `height` are columns because Phase 04 lists and filters on them; the rest stay in `metadata`._

### API Contracts

All routes live under the `videos` prefix (no global prefix, matching Phase 02's `/auth`). Errors use the envelope established in Phase 02 (`{ statusCode, error, message }`, `error` = domain error code, `VALIDATION_ERROR` for DTO failures). The browser never sends file bytes to the API: it uploads parts directly to storage using the presigned URLs below (per `phase-03-videos/TD-02`). Only the 10 GiB limit, accepted types and part size defined in `phase-03-videos/TD-09` are enforced; they come from the single `video` config namespace.

#### POST /videos/uploads (SI-03.6)

Initiates an upload: validates the declaration, creates the draft `Video` (`status = uploading`), starts the S3 multipart upload and returns the part plan.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- filename: string, required — 1–255 characters; extension must be one of `mp4`, `mov`, `mkv`, `webm`
- mime_type: string, required — one of `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm`
- size_bytes: integer, required — min 1, max 10737418240 (10 GiB)
- title: string, optional — max 100 characters; defaults to `filename` without extension

**Response 201:**
- public_id: string (11 characters, base62)
- title: string
- status: string — always `uploading`
- part_size_bytes: integer — 67108864 (64 MiB)
- total_parts: integer — `ceil(size_bytes / part_size_bytes)`

**Error responses:**
- 401 UNAUTHORIZED: when the access token is missing or invalid
- 400 VALIDATION_ERROR: when the body fails validation (missing field, `title` > 100 characters, `size_bytes` < 1)
- 413 FILE_TOO_LARGE: when `size_bytes` exceeds 10737418240
- 415 UNSUPPORTED_VIDEO_TYPE: when `mime_type` or the `filename` extension is not in the allowed list, or when they do not correspond to each other

---

#### POST /videos/:publicId/upload/parts (SI-03.7)

Returns presigned `PUT` URLs for the requested part numbers (batch; the client may request more later as parts finish).

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1–100 unique values, each between 1 and `total_parts`

**Response 200:**
- parts: array of `{ part_number: integer, url: string }` — URLs signed against `S3_PUBLIC_ENDPOINT`
- expires_in: integer — 3600 (seconds)

**Error responses:**
- 401 UNAUTHORIZED: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 INVALID_VIDEO_STATE: when the video is not in `uploading`
- 400 VALIDATION_ERROR: when `part_numbers` is empty, has duplicates, has more than 100 items or contains a number outside `1..total_parts`

---

#### GET /videos/:publicId/upload/parts (SI-03.7)

Lists the parts already stored (resumability: lets the client skip parts after a page reload).

**Request headers:**
- Authorization: Bearer {access_token}

**Response 200:**
- parts: array of `{ part_number: integer, size_bytes: integer, etag: string }`

**Error responses:**
- 401 UNAUTHORIZED: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 INVALID_VIDEO_STATE: when the video is not in `uploading`

---

#### POST /videos/:publicId/upload/complete (SI-03.9)

Client-confirmed completion, verified server-side (`ListParts` + `HeadObject`), then moves the video to `processing` and enqueues the job.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- parts: array, required — 1–10000 items of `{ part_number: integer (min 1), etag: string (non-empty) }`

**Response 202:**
- public_id: string
- status: string — always `processing`

**Error responses:**
- 401 UNAUTHORIZED: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 INVALID_VIDEO_STATE: when the video is not in `uploading`
- 422 UPLOAD_INCOMPLETE: when the stored parts do not match the declared parts/ETags or their summed size differs from `size_bytes`
- 400 VALIDATION_ERROR: when `parts` is empty or has malformed items

---

#### DELETE /videos/:publicId/upload (SI-03.9)

Aborts the multipart upload and discards the draft.

**Request headers:**
- Authorization: Bearer {access_token}

**Response 204:** No content.

**Error responses:**
- 401 UNAUTHORIZED: when the access token is missing or invalid
- 404 VIDEO_NOT_FOUND: when the video does not exist or belongs to another channel
- 409 INVALID_VIDEO_STATE: when the video is not in `uploading`

---

#### GET /videos/:publicId (SI-03.13)

Public read of the video resource. Optional authentication: a valid access token identifies the owner; an invalid/expired token is treated as anonymous (per `phase-03-videos/TD-11`).

**Request headers:**
- Authorization: Bearer {access_token} — optional

**Response 200:**
- public_id: string
- title: string
- status: string — `uploading`, `processing`, `ready` or `failed`
- failure_reason: string | null — only populated for the owner when `status = failed`; `null` otherwise
- duration_seconds: number | null
- width: integer | null
- height: integer | null
- size_bytes: integer
- mime_type: string
- channel: `{ nickname: string, name: string }`
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist, or is not `ready` and the requester is not the owner

---

#### GET /videos/:publicId/stream (SI-03.14)

Returns a presigned `GET` URL for in-browser playback (storage serves `Range` requests, so no full download is needed) (per `phase-03-videos/TD-08`).

**Request headers:**
- Authorization: Bearer {access_token} — optional

**Response 200:**
- url: string — presigned, signed against `S3_PUBLIC_ENDPOINT`
- expires_in: integer — 3600 (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist, or is not `ready` and the requester is not the owner
- 409 VIDEO_NOT_READY: when the requester is the owner and the video is not `ready`

---

#### GET /videos/:publicId/download (SI-03.14)

Same as `/stream`, but the presigned URL carries `response-content-disposition=attachment; filename="{original_filename}"` (per `phase-03-videos/TD-08`).

**Request headers:**
- Authorization: Bearer {access_token} — optional

**Response 200:**
- url: string
- expires_in: integer — 3600 (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist, or is not `ready` and the requester is not the owner
- 409 VIDEO_NOT_READY: when the requester is the owner and the video is not `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.14)

Returns a presigned `GET` URL for the generated JPEG thumbnail.

**Request headers:**
- Authorization: Bearer {access_token} — optional

**Response 200:**
- url: string
- expires_in: integer — 3600 (seconds)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist, or is not `ready` and the requester is not the owner
- 409 VIDEO_NOT_READY: when the requester is the owner and the video is not `ready`

---

#### Validation Rules — upload declaration

- `filename`: required, string, 1–255 characters; the extension (case-insensitive) is checked by the service against `mp4`, `mov`, `mkv`, `webm` (→ 415 `UNSUPPORTED_VIDEO_TYPE`)
- `mime_type`: required, string; checked by the service against `video/mp4`, `video/quicktime`, `video/x-matroska`, `video/webm` and against the filename extension (→ 415 `UNSUPPORTED_VIDEO_TYPE`)
- `size_bytes`: required, integer ≥ 1 by DTO validation; the 10,737,418,240 upper bound is checked by the service (→ 413 `FILE_TOO_LARGE`)
- `title`: optional, string, max 100 characters
- `:publicId` path parameter: 11 base62 characters; any other shape resolves to `VIDEO_NOT_FOUND` (404), not a validation error, so identifiers cannot be probed

---

### Authorization Matrix

Per `phase-03-videos/TD-11`. "Owner" = the authenticated user whose channel owns the video. Non-owners always receive `404 VIDEO_NOT_FOUND` for any write and for any read of a non-`ready` video (the existence of drafts is never revealed).

| Endpoint | Anonymous | Authenticated (not owner) | Owner |
|----------|-----------|---------------------------|-------|
| POST /videos/uploads | ✗ (401) | ✓ (own channel) | ✓ |
| POST /videos/:publicId/upload/parts | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId/upload/parts | ✗ (401) | ✗ (404) | ✓ |
| POST /videos/:publicId/upload/complete | ✗ (401) | ✗ (404) | ✓ |
| DELETE /videos/:publicId/upload | ✗ (401) | ✗ (404) | ✓ |
| GET /videos/:publicId | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 404) | ✓ any status |
| GET /videos/:publicId/stream | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 409) |
| GET /videos/:publicId/download | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 409) |
| GET /videos/:publicId/thumbnail | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 404) | ✓ only when `ready` (else 409) |

---

### Error Catalog

Reuses the Phase 02 envelope and `DomainException` hierarchy; new codes below (per `phase-03-videos/TD-03`, `phase-03-videos/TD-09`, `phase-03-videos/TD-11`).

| errorCode | HTTP | Trigger |
|-----------|------|---------|
| VIDEO_NOT_FOUND | 404 | Unknown `publicId`, malformed `publicId`, write by a non-owner, or read of a non-`ready` video by a non-owner |
| FILE_TOO_LARGE | 413 | Declared `size_bytes` above 10,737,418,240 |
| UNSUPPORTED_VIDEO_TYPE | 415 | Declared MIME type or filename extension outside `mp4`/`mov`/`mkv`/`webm` |
| INVALID_VIDEO_STATE | 409 | Upload operation attempted when the video is not in `uploading` |
| UPLOAD_INCOMPLETE | 422 | `complete` called but stored parts/ETags/total size do not match the declaration |
| VIDEO_NOT_READY | 409 | Owner requests stream, download or thumbnail while `status` is not `ready` |

Persisted (non-HTTP) failure reasons written to `videos.failure_reason` by the worker (per `phase-03-videos/TD-03`, `phase-03-videos/TD-09`): `PROBE_FAILED` (`ffprobe` could not read the file), `NO_VIDEO_STREAM` (no video stream found), `UNSUPPORTED_CONTAINER` (probed format outside the allowed list), `THUMBNAIL_FAILED` (frame extraction failed), `SIZE_MISMATCH` (stored object size differs from the declared size), `RETRIES_EXHAUSTED` (fallback when the job fails 3 times with an unclassified error), `UPLOAD_EXPIRED` (reaper aborted an upload left in `uploading` for more than 24 hours).

---

### Events/Messages

#### video.process

Queue `video-processing` (BullMQ on Redis), job name `process-video`.

**Payload:**

```json
{ "videoId": "uuid" }
```

**Producer:** `VideoQueueProducer` — called by `VideoUploadsService.complete()` right after the video moves to `processing`, and by the reaper when it re-enqueues stuck videos (per `phase-03-videos/TD-04`)
**Consumer:** `VideoProcessor` in the worker process (per `phase-03-videos/TD-05`)
**Trigger:** a verified `POST /videos/:publicId/upload/complete`, or the reaper finding a `processing` video older than 1 hour with no active job
**Delivery semantics:** at-least-once. `jobId = videoId` makes the enqueue idempotent while the job exists; `attempts: 3` with `backoff: { type: 'exponential', delay: 1000 }`; the processor is idempotent (a `ready` video is skipped; storage writes overwrite the same keys) (per `phase-03-videos/TD-04`, `phase-03-videos/TD-03`)

#### video.reap

Queue `video-processing`, job name `reap-stale-videos`, registered as a BullMQ job scheduler (`upsertJobScheduler('video-reaper', { every: 900000 })`) by the worker at startup.

**Payload:**

```json
{}
```

**Producer:** `ReaperScheduler` in the worker process (idempotent upsert on every boot) (per `phase-03-videos/TD-03`)
**Consumer:** `VideoProcessor` (dispatches by `job.name`) delegating to `VideoReaperService`
**Trigger:** every 15 minutes; aborts `uploading` videos older than 24 hours (`AbortMultipartUpload`, status → `failed` with `failure_reason = UPLOAD_EXPIRED`) and re-enqueues `processing` videos with `processing_started_at` older than 1 hour that have no active job
**Delivery semantics:** best-effort; each run is idempotent and a missed run is covered by the next one

---

## Dependency Map

```
SI-03.1 (root)
├── SI-03.2 — depends on SI-03.1 (variáveis S3/Redis antes de subir os serviços e rodar o spike)
│   ├── SI-03.3 — depends on SI-03.2 (storage validado pelo spike antes do módulo)
│   │   └── SI-03.6 — depends on SI-03.3 + SI-03.4 (init abre o multipart e persiste a entidade)
│   │       └── SI-03.7 — depends on SI-03.6 (reusa VideoUploadsService e ownership)
│   │           ├── SI-03.9 — depends on SI-03.7 + SI-03.8 (complete verifica partes e enfileira)
│   │           │   └── SI-03.15 — depends on SI-03.9 + SI-03.12 (reaper reenfileira e aborta multiparts)
│   │           └── SI-03.13 — depends on SI-03.7 + SI-03.5 (leitura usa VideosService e @OptionalAuth)
│   │               └── SI-03.14 — depends on SI-03.13 + SI-03.3 (URLs assinadas sobre a leitura autorizada)
│   ├── SI-03.8 — depends on SI-03.2 (fila precisa do Redis do Compose)
│   │   └── SI-03.12 — depends on SI-03.8 + SI-03.11 (worker consome a fila e chama o processamento)
│   └── SI-03.10 — depends on SI-03.2 + SI-03.4 (ffmpeg/ffprobe no container; constantes de thumbnail)
│       └── SI-03.11 — depends on SI-03.3 + SI-03.4 + SI-03.10 (orquestra storage, mídia e entidade)
└── SI-03.4 — depends on SI-03.1 (entidade e constantes)

SI-03.5 (root, independent — @OptionalAuth)

SI-03.14 + SI-03.15
└── SI-03.16 — depends on SI-03.14 + SI-03.15 (OpenAPI e fluxo ponta a ponta exigem tudo pronto)
    └── SI-03.17 — depends on SI-03.16 (documentação confere contra o código final)
```

Linearized implementation order: SI-03.1 → SI-03.2 (gate: spike do storage) → SI-03.3, SI-03.4, SI-03.5 (paralelas) → SI-03.6 → SI-03.7 → SI-03.8, SI-03.10 (paralelas) → SI-03.9, SI-03.11 (paralelas) → SI-03.12, SI-03.13 (paralelas) → SI-03.14, SI-03.15 (paralelas) → SI-03.16 → SI-03.17

---

## Deliverables

- [ ] SI-03.1 — Instalar dependências e criar namespaces de configuração
- [ ] SI-03.2 — Infra: SeaweedFS, Redis, FFmpeg e spike do storage
- [ ] SI-03.3 — Módulo de storage (cliente S3, chaves e bootstrap do bucket)
- [ ] SI-03.4 — Entidade Video, migration e identificador público
- [ ] SI-03.5 — Autenticação opcional (`@OptionalAuth`)
- [ ] SI-03.6 — Iniciar upload (pré-cadastro do rascunho)
- [ ] SI-03.7 — URLs pré-assinadas de partes e retomada
- [ ] SI-03.8 — Módulo de fila e producer do job de processamento
- [ ] SI-03.9 — Concluir e abortar upload
- [ ] SI-03.10 — Serviços de mídia (ffprobe e thumbnail)
- [ ] SI-03.11 — Orquestração do processamento do vídeo
- [ ] SI-03.12 — Entrypoint e container do worker
- [ ] SI-03.13 — Consulta pública do vídeo (`GET /videos/:publicId`)
- [ ] SI-03.14 — URLs de streaming, download e thumbnail
- [ ] SI-03.15 — Reaper de uploads abandonados e processamentos travados
- [ ] SI-03.16 — Contrato OpenAPI e fluxo ponta a ponta
- [ ] SI-03.17 — Documentação operacional e `CLAUDE.md`

**Full test suites:**

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
- [ ] `docker compose up -d` sobe API, Postgres, Mailpit, storage, Redis e worker, todos em execução (`docker compose ps`)
