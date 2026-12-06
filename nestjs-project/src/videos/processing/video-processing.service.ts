import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { UnrecoverableError } from 'bullmq';
import { Repository } from 'typeorm';
import { assertAllowedContainer } from '../../media/container-validator';
import { MediaError } from '../../media/media.errors';
import {
  type MediaInfo,
  MediaProbeService,
} from '../../media/media-probe.service';
import { ThumbnailService } from '../../media/thumbnail.service';
import { thumbnailObjectKey } from '../../storage/storage-keys';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { THUMBNAIL } from '../video.constants';
import {
  type FailureReason,
  PermanentProcessingError,
} from './video-processing.errors';

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaProbeService: MediaProbeService,
    private readonly thumbnailService: ThumbnailService,
  ) {}

  /**
   * Turns a `processing` video into a `ready` one: validates the stored object,
   * extracts the metadata and the thumbnail and persists them. Idempotent — a
   * video that is not `processing` is skipped, so queue redeliveries are safe.
   *
   * Permanent failures mark the video `failed` and throw `UnrecoverableError`
   * (no retries are consumed); transient failures are rethrown so BullMQ
   * retries them with backoff.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId },
    });
    if (!video || video.status !== VideoStatus.PROCESSING) {
      this.logger.log(`Skipping video ${videoId}: nothing to process`);
      return;
    }

    const workDir = await mkdtemp(join(tmpdir(), 'video-'));
    try {
      await this.processVideo(video, workDir);
    } catch (error) {
      const permanent = this.asPermanentError(error);
      if (!permanent) {
        throw error;
      }
      await this.markFailed(video.id, permanent.reason);
      throw new UnrecoverableError(`${permanent.reason}: ${permanent.message}`);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  /** Marks a video `failed`, only while it is still `processing`. */
  async markFailed(videoId: string, reason: FailureReason): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.FAILED, failure_reason: reason },
    );
  }

  private async processVideo(video: Video, workDir: string): Promise<void> {
    const head = await this.storageService.headObject(video.storage_key);
    if (!head || head.size !== Number(video.size_bytes)) {
      throw new PermanentProcessingError(
        'SIZE_MISMATCH',
        `Stored object size ${head?.size ?? 'missing'} differs from ${video.size_bytes}`,
      );
    }

    const localFile = join(workDir, 'original');
    let hasLocalFile = false;
    const downloadOnce = async (): Promise<string> => {
      if (!hasLocalFile) {
        await this.storageService.downloadToFile(video.storage_key, localFile);
        hasLocalFile = true;
      }
      return localFile;
    };

    // Ranged reads over a presigned URL first; a full download only as fallback.
    const url = await this.storageService.presignGetInternal(video.storage_key);
    let input = url;
    let info: MediaInfo;
    try {
      info = await this.mediaProbeService.probe(url);
    } catch (error) {
      if (!(error instanceof MediaError) || error.code !== 'PROBE_FAILED') {
        throw error;
      }
      input = await downloadOnce();
      info = await this.mediaProbeService.probe(input);
    }
    assertAllowedContainer(info.formatName);

    const thumbnailPath = join(workDir, 'thumbnail.jpg');
    try {
      await this.thumbnailService.extractFrame(
        input,
        info.durationSeconds,
        thumbnailPath,
      );
    } catch (error) {
      if (
        !(error instanceof MediaError) ||
        error.code !== 'THUMBNAIL_FAILED' ||
        input !== url
      ) {
        throw error;
      }
      await this.thumbnailService.extractFrame(
        await downloadOnce(),
        info.durationSeconds,
        thumbnailPath,
      );
    }

    const thumbnailKey = thumbnailObjectKey(video.id);
    await this.storageService.putObject(
      thumbnailKey,
      await readFile(thumbnailPath),
      THUMBNAIL.CONTENT_TYPE,
    );

    await this.videoRepository.update(
      { id: video.id, status: VideoStatus.PROCESSING },
      {
        duration_seconds: info.durationSeconds,
        width: info.width,
        height: info.height,
        metadata: {
          format_name: info.formatName,
          video_codec: info.videoCodec,
          audio_codec: info.audioCodec ?? undefined,
          bit_rate: info.bitRate ?? undefined,
          frame_rate: info.frameRate ?? undefined,
        },
        thumbnail_key: thumbnailKey,
        status: VideoStatus.READY,
        failure_reason: null,
      },
    );
  }

  /** Maps errors that retrying cannot fix to a persisted failure reason. */
  private asPermanentError(error: unknown): PermanentProcessingError | null {
    if (error instanceof PermanentProcessingError) return error;
    if (error instanceof MediaError) {
      return new PermanentProcessingError(error.code, error.message);
    }
    return null;
  }
}
