/** Accepted video formats: file extension → MIME type (phase-03-videos/TD-09). */
export const ALLOWED_VIDEO_TYPES = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
} as const;

export type VideoExtension = keyof typeof ALLOWED_VIDEO_TYPES;

/** Length of the base62 identifier used in public video URLs (TD-07). */
export const PUBLIC_ID_LENGTH = 11;

/** Thumbnail format shared with Phase 04's custom thumbnail upload (TD-10). */
export const THUMBNAIL = {
  WIDTH: 1280,
  HEIGHT: 720,
  /** Frame position as a fraction of the video duration. */
  POSITION_RATIO: 0.1,
  CONTENT_TYPE: 'image/jpeg',
} as const;

/** Job attempts before a video is marked `failed` (TD-03). */
export const PROCESSING_ATTEMPTS = 3;

export const MAX_TITLE_LENGTH = 100;
export const MAX_FILENAME_LENGTH = 255;
