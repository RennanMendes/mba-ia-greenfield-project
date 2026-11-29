---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.9
target_file: test/videos-upload-complete.e2e-spec.ts
---

# POST /videos/:publicId/upload/complete and DELETE /videos/:publicId/upload Test Plan

## Application Overview

Conclui o upload com verificação no servidor (`ListParts` + `HeadObject`), move o vídeo para `processing` e enfileira o job; também permite abortar o upload e descartar o rascunho. Apenas o dono acessa.

## Test Scenarios

### 1. Conclusão e aborto

**Setup:** `beforeEach` limpa as tabelas de teste e as chaves da fila no Redis; sobe o `AppModule` com pipes/filters globais; `S3_PUBLIC_ENDPOINT` aponta para o host `storage`; cria dois usuários confirmados (dono e outro) e um vídeo em `uploading` do dono com a parte `1` enviada via URL pré-assinada (MP4 pequeno gerado com `ffmpeg -f lavfi`).

#### 1.1. complete-moves-to-processing-and-enqueues

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/{publicId}/upload/complete pelo dono com `{ parts: [{ part_number: 1, etag }] }`
    - expect: status 202
    - expect: body `status: "processing"`
    - expect: vídeo com `processing_started_at` preenchido e `upload_id` nulo
    - expect: job `process-video` na fila com `jobId` igual ao id interno do vídeo

#### 1.2. complete-with-missing-or-wrong-parts-rejected

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/{publicId}/upload/complete com `etag` incorreto
    - expect: status 422
    - expect: `error: "UPLOAD_INCOMPLETE"`
    - expect: vídeo continua `uploading`
  2. POST /videos/{publicId}/upload/complete em vídeo `total_parts: 2` informando só a parte 1
    - expect: status 422
    - expect: `error: "UPLOAD_INCOMPLETE"`

#### 1.3. concurrent-complete-single-winner

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. Duas chamadas simultâneas de POST /videos/{publicId}/upload/complete pelo dono
    - expect: exatamente um status 202 e um 409 com `error: "INVALID_VIDEO_STATE"`
    - expect: exatamente um job na fila para o vídeo

#### 1.4. complete-on-processing-video-rejected

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST complete com sucesso, depois POST complete novamente
    - expect: segunda chamada com status 409
    - expect: `error: "INVALID_VIDEO_STATE"`

#### 1.5. abort-discards-draft

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. DELETE /videos/{publicId}/upload pelo dono
    - expect: status 204 sem corpo
    - expect: linha do vídeo removida de `videos`
    - expect: multipart abortado (listagem de uploads em andamento do storage não contém o `upload_id`)

#### 1.6. upload-lifecycle-hides-video-from-non-owner

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST complete e DELETE upload pelo outro usuário autenticado
    - expect: status 404 em ambas
    - expect: `error: "VIDEO_NOT_FOUND"`
  2. POST complete com `publicId` inexistente pelo dono
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`

#### 1.7. upload-lifecycle-requires-authentication

**Covers AC:** #8
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST complete e DELETE upload sem `Authorization`
    - expect: status 401 em ambas
