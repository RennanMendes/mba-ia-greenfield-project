export type MediaErrorCode =
  | 'PROBE_FAILED'
  | 'NO_VIDEO_STREAM'
  | 'UNSUPPORTED_CONTAINER'
  | 'THUMBNAIL_FAILED';

/** Failure of an ffprobe/ffmpeg operation, tagged with the stored reason. */
export class MediaError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MediaError';
  }
}
