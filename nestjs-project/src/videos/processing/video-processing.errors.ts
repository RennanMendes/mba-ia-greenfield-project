/** Reasons persisted in `videos.failure_reason` (see the plan's Error Catalog). */
export type FailureReason =
  | 'PROBE_FAILED'
  | 'NO_VIDEO_STREAM'
  | 'UNSUPPORTED_CONTAINER'
  | 'THUMBNAIL_FAILED'
  | 'SIZE_MISMATCH'
  | 'RETRIES_EXHAUSTED'
  | 'UPLOAD_EXPIRED';

/** A failure that retrying cannot fix (corrupt file, unsupported format...). */
export class PermanentProcessingError extends Error {
  constructor(
    readonly reason: FailureReason,
    message: string,
  ) {
    super(message);
    this.name = 'PermanentProcessingError';
  }
}
