import { registerAs } from '@nestjs/config';

const DEFAULT_MAX_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // 10 GiB
const DEFAULT_PART_SIZE_BYTES = 64 * 1024 * 1024; // 64 MiB

export default registerAs('video', () => ({
  maxSizeBytes: parseInt(
    process.env.VIDEO_MAX_SIZE_BYTES || String(DEFAULT_MAX_SIZE_BYTES),
    10,
  ),
  partSizeBytes: parseInt(
    process.env.VIDEO_PART_SIZE_BYTES || String(DEFAULT_PART_SIZE_BYTES),
    10,
  ),
  urlTtlSeconds: parseInt(process.env.VIDEO_URL_TTL_SECONDS || '3600', 10),
  uploadExpirationHours: parseInt(
    process.env.VIDEO_UPLOAD_EXPIRATION_HOURS || '24',
    10,
  ),
  processingTimeoutHours: parseInt(
    process.env.VIDEO_PROCESSING_TIMEOUT_HOURS || '1',
    10,
  ),
  reaperIntervalMinutes: parseInt(
    process.env.VIDEO_REAPER_INTERVAL_MINUTES || '15',
    10,
  ),
}));
