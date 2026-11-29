/** Payload of the `process-video` job (event `video.process`). */
export interface VideoProcessingJobData {
  /** Internal video UUID; also used as the BullMQ jobId. */
  videoId: string;
}
