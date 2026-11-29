---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.7
target_file: test/videos-upload-parts.e2e-spec.ts
---

# POST/GET /videos/:publicId/upload/parts Test Plan

## Application Overview

Entrega ao navegador as URLs pré-assinadas de `PUT` por parte e lista as partes já gravadas no storage, permitindo envio paralelo e retomada. Apenas o dono do vídeo em `uploading` acessa.

## Test Scenarios

### 1. URLs de partes e retomada

**Setup:** `beforeEach` limpa as tabelas de teste; sobe o `AppModule` com pipes/filters globais; `S3_PUBLIC_ENDPOINT` aponta para o host `storage`; cria dois usuários confirmados (dono e outro) e um vídeo em `uploading` do dono via `POST /videos/uploads`.

#### 1.1. presign-part-and-list-uploaded

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/{publicId}/upload/parts pelo dono com `{ part_numbers: [1] }`
    - expect: status 200
    - expect: `parts` com uma URL para `part_number: 1` e `expires_in: 3600`
  2. PUT de alguns bytes na URL retornada
    - expect: resposta com cabeçalho `ETag`
  3. GET /videos/{publicId}/upload/parts pelo dono
    - expect: status 200
    - expect: `parts` contém `part_number: 1` com `size_bytes` e `etag`

#### 1.2. presign-invalid-part-numbers-rejected

**Covers AC:** #3, #4
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/{publicId}/upload/parts com `{ part_numbers: [2] }` em vídeo com `total_parts: 1`
    - expect: status 400
    - expect: `error: "VALIDATION_ERROR"`
  2. POST com `{ part_numbers: [1, 1] }`
    - expect: status 400
    - expect: `error: "VALIDATION_ERROR"`
  3. POST com `{ part_numbers: [] }`
    - expect: status 400
    - expect: `error: "VALIDATION_ERROR"`

#### 1.3. parts-routes-hide-video-from-non-owner

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST /videos/{publicId}/upload/parts pelo outro usuário autenticado
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`
  2. GET /videos/{publicId}/upload/parts pelo outro usuário
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`
  3. GET /videos/zzzzzzzzzzz/upload/parts pelo dono (publicId inexistente)
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`

#### 1.4. parts-routes-require-uploading-state

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. Atualizar o vídeo para `status = processing` diretamente no banco
    - expect: vídeo em `processing`
  2. POST /videos/{publicId}/upload/parts pelo dono
    - expect: status 409
    - expect: `error: "INVALID_VIDEO_STATE"`
  3. GET /videos/{publicId}/upload/parts pelo dono
    - expect: status 409
    - expect: `error: "INVALID_VIDEO_STATE"`

#### 1.5. parts-routes-require-authentication

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. POST e GET em /videos/{publicId}/upload/parts sem `Authorization`
    - expect: status 401 em ambas
