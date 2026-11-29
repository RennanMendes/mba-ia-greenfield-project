import { PROCESSING_ATTEMPTS } from '../videos/video.constants';

export const VIDEO_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';
export const REAP_VIDEOS_JOB = 'reap-stale-videos';
export const REAPER_SCHEDULER_ID = 'video-reaper';

/** Retry policy for a video processing job (phase-03-videos/TD-03, TD-04). */
export const PROCESS_VIDEO_JOB_OPTIONS = {
  attempts: PROCESSING_ATTEMPTS,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 3600 },
} as const;

/** Job states in which a video still has pending or running work. */
export const ACTIVE_JOB_STATES = [
  'waiting',
  'active',
  'delayed',
  'prioritized',
  'waiting-children',
] as const;
