---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.13
target_file: test/videos-detail.e2e-spec.ts
---

# GET /videos/:publicId Test Plan

## Application Overview

Expõe o recurso de vídeo pela URL única. Qualquer pessoa vê vídeos `ready`; qualquer outro status só é visível ao dono (autenticação opcional), com `404` para os demais.

## Test Scenarios

### 1. Visibilidade do vídeo

**Setup:** `beforeEach` limpa as tabelas de teste; sobe o `AppModule` com pipes/filters globais; cria dois usuários confirmados (dono e outro) e insere vídeos diretamente no banco nos estados `ready`, `processing`, `failed` e `uploading` no canal do dono.

#### 1.1. ready-video-is-public

**Covers AC:** #1
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId} sem `Authorization` para o vídeo `ready`
    - expect: status 200
    - expect: body com `public_id`, `title`, `status: "ready"`, `duration_seconds`, `width`, `height`, `size_bytes`, `mime_type`, `channel` (`nickname`, `name`) e `created_at`

#### 1.2. non-ready-video-hidden-from-anonymous

**Covers AC:** #2
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId} sem `Authorization` para o vídeo `processing`
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`

#### 1.3. owner-sees-any-status

**Covers AC:** #3, #4
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId} pelo dono para o vídeo `processing`
    - expect: status 200 com `status: "processing"`
  2. GET pelo dono para o vídeo `failed`
    - expect: status 200 com `failure_reason` preenchido
  3. GET pelo dono para o vídeo `ready`
    - expect: status 200 com `failure_reason: null`

#### 1.4. non-ready-video-hidden-from-other-user

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId} por outro usuário autenticado para o vídeo `uploading`
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`

#### 1.5. expired-token-treated-as-anonymous

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId} do vídeo `ready` com um `access_token` expirado
    - expect: status 200 (tratado como anônimo, sem 401)

#### 1.6. malformed-public-id-returns-not-found

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/abc
    - expect: status 404
    - expect: `error: "VIDEO_NOT_FOUND"`
