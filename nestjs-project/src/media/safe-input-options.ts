/**
 * Input options for ffprobe/ffmpeg, which read files uploaded by users.
 *
 * Without them a file named `x.mp4` that is really an HLS/DASH/concat playlist
 * is demuxed as such, and the worker (inside the Compose network) would fetch
 * whatever URLs the playlist names — a server-side request forgery. Only the
 * accepted containers may be demuxed, and only the protocols needed to read
 * the local fallback file and the presigned storage URL may be used.
 */
export const SAFE_INPUT_OPTIONS = [
  '-format_whitelist',
  'mov,mp4,matroska,webm',
  '-protocol_whitelist',
  'file,http,https,tcp,tls,crypto',
];
