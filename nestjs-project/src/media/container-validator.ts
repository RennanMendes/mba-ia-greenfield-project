import { MediaError } from './media.errors';

/**
 * `format_name` values ffprobe reports for the accepted containers
 * (mp4/mov share the ISO-BMFF demuxer; mkv/webm share Matroska).
 */
const ALLOWED_FORMAT_TOKENS = ['mov', 'mp4', 'matroska', 'webm'];

/** Throws `UNSUPPORTED_CONTAINER` unless ffprobe detected an accepted format. */
export function assertAllowedContainer(formatName: string): void {
  const tokens = formatName.split(',').map((token) => token.trim());
  if (!tokens.some((token) => ALLOWED_FORMAT_TOKENS.includes(token))) {
    throw new MediaError(
      'UNSUPPORTED_CONTAINER',
      `Container "${formatName}" is not supported`,
    );
  }
}
