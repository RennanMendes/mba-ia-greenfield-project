---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-11-28T19:38:23-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-11-28T19:23:24-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-11-28T19:38:20-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "TD-09: '10GB' (GB vs GiB) and the allowed formats are not fixed"
    resolved_by: phase-03-videos/TD-09
  - id: AMB-2
    status: resolved
    summary: "Draft title: where does it come from at pre-registration?"
    resolved_by: phase-03-videos/TD-03
  - id: AMB-3
    status: resolved
    summary: "TD-03 reaper thresholds ('N hours', stuck processing) unspecified"
    resolved_by: phase-03-videos/TD-03
  - id: MD-1
    status: resolved
    summary: "No TD for who may init/stream/download which video states"
    resolved_by: phase-03-videos/TD-11
  - id: MD-2
    status: resolved
    summary: "No TD for bucket/key layout, presign TTLs and CORS"
    resolved_by: phase-03-videos/TD-12
  - id: MD-3
    status: resolved
    summary: "No TD pins the libraries (S3 client, presigner, BullMQ, nanoid)"
    resolved_by: phase-03-videos/TD-13
  - id: OQ-1
    status: resolved
    summary: "TD-01 SeaweedFS spike result and fallback are undefined"
    resolved_by: phase-03-videos/TD-01
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

_(carried from the previous validation run; each was closed by decisions added to `technical-decisions-phase-03-videos.md` on 2026-11-28 and regenerated into context.md by `/plan-context 03`)_

- **AMB-1** _(resolved_by phase-03-videos/TD-09)_ — TD-09: "10GB" (GB vs GiB) and the allowed formats are not fixed. Closed: 10 GiB = 10,737,418,240 bytes; mp4, mov, mkv, webm; 64 MiB parts.
- **AMB-2** _(resolved_by phase-03-videos/TD-03)_ — Draft title source at pre-registration. Closed: optional `title` at init (max 100 characters), default = file name without extension, stored NOT NULL.
- **AMB-3** _(resolved_by phase-03-videos/TD-03)_ — Reaper thresholds unspecified. Closed: BullMQ repeatable job in the worker every 15 min; abort `uploading` after 24 h; re-enqueue `processing` after 1 h without an active job.
- **MD-1** _(resolved_by phase-03-videos/TD-11)_ — No decision on who may init/stream/download which video states. Closed: writes require JWT + ownership; reads public when `ready`, owner-only (404 otherwise).
- **MD-2** _(resolved_by phase-03-videos/TD-12)_ — No decision on bucket/key layout, presign TTLs and CORS. Closed: one private bucket `streamtube`, keys by internal video id, 1-hour presigned URLs, CORS via idempotent bootstrap.
- **MD-3** _(resolved_by phase-03-videos/TD-13)_ — Libraries not pinned. Closed: AWS SDK v3 (TD-13), `@nestjs/bullmq` + `bullmq` (TD-04), `public_id` generated with `node:crypto` (TD-07, no `nanoid`).
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — SeaweedFS spike result and fallback undefined. Closed: the spike is the first acceptance gate of the infrastructure SI, the image tag is pinned there, and the fallback store is Garage.
