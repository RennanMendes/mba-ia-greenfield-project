---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.6
target_file: test/videos-upload-init.e2e-spec.ts
---

# POST /videos/uploads Test Plan

## Application Overview

Inicia um upload: valida a declaração do arquivo, cria o vídeo como rascunho (`uploading`) no canal do usuário autenticado, abre o multipart no storage e devolve o plano de partes. Nenhum byte do vídeo passa pela API.

## Test Scenarios

### 1. Início de upload

**Setup:** `beforeEach` limpa as tabelas de teste; sobe o `AppModule` com `ValidationPipe`, `DomainExceptionFilter` e `ValidationExceptionFilter` globais; cria e confirma um usuário e obtém o `access_token`.

#### 1.1. init-valid-declaration-creates-draft

**Covers AC:** #1, #8
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads autenticado com `{ filename: "aula 1.mp4", mime_type: "video/mp4", size_bytes: 1048576 }`
    - expect: status 201
    - expect: body com `public_id` de 11 caracteres, `title: "aula 1"`, `status: "uploading"`, `part_size_bytes: 67108864`, `total_parts: 1`
    - expect: linha em `videos` com `status = uploading`, `upload_id` preenchido e `channel_id` do canal do usuário

#### 1.2. init-at-size-limit-returns-160-parts

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads autenticado com `size_bytes: 10737418240`, `filename: "grande.mkv"`, `mime_type: "video/x-matroska"`
    - expect: status 201
    - expect: `total_parts` igual a 160

#### 1.3. init-above-limit-rejected

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads autenticado com `size_bytes: 10737418241`
    - expect: status 413
    - expect: body `error: "FILE_TOO_LARGE"`
    - expect: nenhuma linha criada em `videos`

#### 1.4. init-unsupported-type-rejected

**Covers AC:** #4, #5
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads autenticado com `mime_type: "video/avi"` e `filename: "a.avi"`
    - expect: status 415
    - expect: body `error: "UNSUPPORTED_VIDEO_TYPE"`
  2. POST /videos/uploads autenticado com `mime_type: "video/webm"` e `filename: "a.mp4"`
    - expect: status 415
    - expect: body `error: "UNSUPPORTED_VIDEO_TYPE"`

#### 1.5. init-title-too-long-rejected

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads autenticado com `title` de 101 caracteres
    - expect: status 400
    - expect: body `error: "VALIDATION_ERROR"`

#### 1.6. init-requires-authentication

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/uploads sem header `Authorization`
    - expect: status 401
