import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  FileTooLargeException,
  InvalidPartNumbersException,
  InvalidVideoStateException,
  UnsupportedVideoTypeException,
  UploadIncompleteException,
  VideoNotFoundException,
} from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { VideoQueueProducer } from '../queue/video-queue.producer';
import { StorageService, type UploadedPart } from '../storage/storage.service';
import { videoObjectKey } from '../storage/storage-keys';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { InitUploadDto } from './dto/init-upload.dto';
import { InitUploadResponseDto } from './dto/init-upload-response.dto';
import { PresignPartsDto } from './dto/presign-parts.dto';
import {
  PresignPartsResponseDto,
  UploadedPartsResponseDto,
} from './dto/upload-parts-response.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideosService } from './videos.service';
import {
  ALLOWED_VIDEO_TYPES,
  MAX_TITLE_LENGTH,
  type VideoExtension,
} from './video.constants';

const PG_UNIQUE_VIOLATION = '23505';
const MAX_PUBLIC_ID_ATTEMPTS = 5;

function normalizeEtag(etag: string): string {
  return etag.replace(/"/g, '');
}

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = error as QueryFailedError & {
    code?: string;
    detail?: string;
  };
  return (
    driverError.code === PG_UNIQUE_VIOLATION &&
    typeof driverError.detail === 'string' &&
    driverError.detail.includes('public_id')
  );
}

@Injectable()
export class VideoUploadsService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly videosService: VideosService,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly videoQueueProducer: VideoQueueProducer,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  /**
   * Creates the draft video and opens the multipart upload. No video bytes pass
   * through the API: the client uploads each part straight to the storage.
   */
  async initUpload(
    userId: string,
    dto: InitUploadDto,
  ): Promise<InitUploadResponseDto> {
    const extension = this.resolveExtension(dto);
    if (dto.size_bytes > this.config.maxSizeBytes) {
      throw new FileTooLargeException(this.config.maxSizeBytes);
    }

    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new Error(`User ${userId} has no channel`);
    }

    const id = randomUUID();
    const storageKey = videoObjectKey(id, extension);
    const title = this.resolveTitle(dto);
    const video = await this.saveDraft({
      id,
      channel_id: channel.id,
      title,
      original_filename: dto.filename,
      mime_type: dto.mime_type,
      size_bytes: dto.size_bytes,
      storage_key: storageKey,
      status: VideoStatus.UPLOADING,
    });

    try {
      video.upload_id = await this.storageService.createMultipartUpload(
        storageKey,
        dto.mime_type,
      );
      await this.videoRepository.save(video);
    } catch (error) {
      await this.videoRepository.delete({ id: video.id });
      throw error;
    }

    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      part_size_bytes: this.config.partSizeBytes,
      total_parts: this.totalPartsFor(video),
    };
  }

  /** Signs one presigned PUT URL per requested part of an open upload. */
  async presignParts(
    userId: string,
    publicId: string,
    dto: PresignPartsDto,
  ): Promise<PresignPartsResponseDto> {
    const video = await this.findUploadingVideo(userId, publicId);
    const totalParts = this.totalPartsFor(video);
    if (dto.part_numbers.some((part) => part > totalParts)) {
      throw new InvalidPartNumbersException(totalParts);
    }

    const parts = await Promise.all(
      dto.part_numbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.presignUploadPart(
          video.storage_key,
          video.upload_id as string,
          partNumber,
        ),
      })),
    );
    return { parts, expires_in: this.config.urlTtlSeconds };
  }

  /** Lists the parts already stored, so an interrupted upload can resume. */
  async listUploadedParts(
    userId: string,
    publicId: string,
  ): Promise<UploadedPartsResponseDto> {
    const video = await this.findUploadingVideo(userId, publicId);
    const parts = await this.storageService.listParts(
      video.storage_key,
      video.upload_id as string,
    );
    return {
      parts: parts.map((part) => ({
        part_number: part.partNumber,
        size_bytes: part.size,
        etag: part.etag,
      })),
    };
  }

  /**
   * Confirms the upload: the server verifies the stored parts against what the
   * client reported, completes the multipart upload, moves the video to
   * `processing` and enqueues the processing job. The video row is locked so
   * concurrent completions cannot both succeed.
   */
  async completeUpload(
    userId: string,
    publicId: string,
    dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    const owned = await this.videosService.findOwnedOrFail(userId, publicId);

    const outcome = await this.videoRepository.manager.transaction(
      async (manager) => {
        const video = await this.lockUploadingVideo(
          manager,
          owned.id,
          'completion',
        );
        const uploadId = video.upload_id as string;
        // A previous attempt may have completed the multipart upload in the
        // storage and then failed (storage blip, DB error): the upload no
        // longer exists, so skip straight to the final size check.
        const stored = await this.listPartsIfOpen(video.storage_key, uploadId);
        if (stored) {
          this.assertPartsMatch(video, dto, stored);
          await this.storageService.completeMultipartUpload(
            video.storage_key,
            uploadId,
            stored.map((part) => ({
              partNumber: part.partNumber,
              etag: part.etag,
            })),
          );
        }

        const head = await this.storageService.headObject(video.storage_key);
        if (head?.size !== Number(video.size_bytes)) {
          await manager.update(Video, video.id, {
            status: VideoStatus.FAILED,
            failure_reason: 'SIZE_MISMATCH',
            upload_id: null,
          });
          return { videoId: video.id, sizeMismatch: true };
        }

        await manager.update(Video, video.id, {
          status: VideoStatus.PROCESSING,
          processing_started_at: new Date(),
          upload_id: null,
        });
        return { videoId: video.id, sizeMismatch: false };
      },
    );

    if (outcome.sizeMismatch) {
      throw new UploadIncompleteException(
        'the stored object size differs from the declared size',
      );
    }
    await this.videoQueueProducer.enqueueProcessing(outcome.videoId);

    return { public_id: owned.public_id, status: VideoStatus.PROCESSING };
  }

  /** Aborts the multipart upload and discards the draft video. */
  async abortUpload(userId: string, publicId: string): Promise<void> {
    const owned = await this.videosService.findOwnedOrFail(userId, publicId);

    await this.videoRepository.manager.transaction(async (manager) => {
      const video = await this.lockUploadingVideo(
        manager,
        owned.id,
        'abortion',
      );
      await this.storageService.abortMultipartUpload(
        video.storage_key,
        video.upload_id as string,
      );
      await manager.delete(Video, { id: video.id });
    });
  }

  /** Stored parts of an open upload, or `null` when it was already completed. */
  private async listPartsIfOpen(
    key: string,
    uploadId: string,
  ): Promise<UploadedPart[] | null> {
    try {
      return await this.storageService.listParts(key, uploadId);
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchUpload') return null;
      throw error;
    }
  }

  private async lockUploadingVideo(
    manager: EntityManager,
    id: string,
    operation: string,
  ): Promise<Video> {
    const video = await manager.findOne(Video, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    if (video.status !== VideoStatus.UPLOADING || !video.upload_id) {
      throw new InvalidVideoStateException(operation);
    }
    return video;
  }

  private assertPartsMatch(
    video: Video,
    dto: CompleteUploadDto,
    stored: UploadedPart[],
  ): void {
    const totalParts = this.totalPartsFor(video);
    if (stored.length !== totalParts) {
      throw new UploadIncompleteException(
        `expected ${totalParts} stored parts, found ${stored.length}`,
      );
    }
    const reported = new Map(
      dto.parts.map((part) => [part.part_number, normalizeEtag(part.etag)]),
    );
    for (const part of stored) {
      if (reported.get(part.partNumber) !== normalizeEtag(part.etag)) {
        throw new UploadIncompleteException(
          `part ${part.partNumber} is missing or has a different ETag`,
        );
      }
    }
    const storedBytes = stored.reduce((sum, part) => sum + part.size, 0);
    if (storedBytes !== Number(video.size_bytes)) {
      throw new UploadIncompleteException(
        'the stored parts do not add up to the declared size',
      );
    }
  }

  private async findUploadingVideo(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const video = await this.videosService.findOwnedOrFail(userId, publicId);
    if (video.status !== VideoStatus.UPLOADING || !video.upload_id) {
      throw new InvalidVideoStateException('part uploads');
    }
    return video;
  }

  private totalPartsFor(video: Video): number {
    return Math.ceil(video.size_bytes / this.config.partSizeBytes);
  }

  private resolveExtension(dto: InitUploadDto): VideoExtension {
    const extension = dto.filename.split('.').pop()?.toLowerCase() ?? '';
    const expectedMime = (ALLOWED_VIDEO_TYPES as Record<string, string>)[
      extension
    ];
    if (!expectedMime || expectedMime !== dto.mime_type) {
      throw new UnsupportedVideoTypeException();
    }
    return extension as VideoExtension;
  }

  private resolveTitle(dto: InitUploadDto): string {
    const explicit = dto.title?.trim();
    if (explicit) return explicit;

    const withoutExtension = dto.filename.replace(/\.[^.]+$/, '').trim();
    return (withoutExtension || dto.filename).slice(0, MAX_TITLE_LENGTH);
  }

  private async saveDraft(data: Partial<Video>): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            ...data,
            public_id: generatePublicId(),
          }),
        );
      } catch (error) {
        if (!isPublicIdCollision(error) || attempt >= MAX_PUBLIC_ID_ATTEMPTS) {
          throw error;
        }
      }
    }
  }
}
