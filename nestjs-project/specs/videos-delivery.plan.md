---
subproject: backend
runner: jest+supertest
scope: phase-03-videos
si: SI-03.14
target_file: test/videos-delivery.e2e-spec.ts
---

# GET /videos/:publicId/stream, /download and /thumbnail Test Plan

## Application Overview

Entrega streaming, download e thumbnail por URLs pré-assinadas de 1 hora assinadas contra `S3_PUBLIC_ENDPOINT`; o tráfego pesado vai direto ao storage (com `Range`) e a autorização é aplicada por requisição.

## Test Scenarios

### 1. URLs de entrega

**Setup:** `beforeEach` limpa as tabelas de teste; sobe o `AppModule` com pipes/filters globais; `S3_PUBLIC_ENDPOINT` aponta para o host `storage`; cria dois usuários confirmados; faz upload de um MP4 pequeno (gerado com `ffmpeg -f lavfi`) e de um thumbnail JPEG ao storage, e insere vídeos `ready` e `processing` no banco do canal do dono.

#### 1.1. stream-url-supports-range

**Covers AC:** #1, #2
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId}/stream sem `Authorization` para o vídeo `ready`
    - expect: status 200 com `url` e `expires_in: 3600`
  2. GET na `url` com `Range: bytes=0-1023`
    - expect: status 206 com 1024 bytes

#### 1.2. download-url-forces-attachment

**Covers AC:** #3
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId}/download para o vídeo `ready`
    - expect: status 200 com `url`
  2. GET na `url`
    - expect: cabeçalho `Content-Disposition` contendo `attachment` e o nome original do arquivo

#### 1.3. thumbnail-url-serves-jpeg

**Covers AC:** #4
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId}/thumbnail para o vídeo `ready`
    - expect: status 200 com `url`
  2. GET na `url`
    - expect: `Content-Type: image/jpeg`

#### 1.4. non-ready-video-hidden-from-anonymous

**Covers AC:** #5
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId}/stream, /download e /thumbnail sem `Authorization` para o vídeo `processing`
    - expect: status 404 nas três
    - expect: `error: "VIDEO_NOT_FOUND"`

#### 1.5. owner-gets-not-ready-conflict

**Covers AC:** #6
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/{publicId}/stream, /download e /thumbnail pelo dono para o vídeo `processing`
    - expect: status 409 nas três
    - expect: `error: "VIDEO_NOT_READY"`

#### 1.6. unknown-public-id-returns-not-found

**Covers AC:** #7
**Source:** auto
**Last sync:** 2026-11-28T22:55:00Z

**Steps:**
  1. GET /videos/zzzzzzzzzzz/stream, /download e /thumbnail
    - expect: status 404 nas três
    - expect: `error: "VIDEO_NOT_FOUND"`
