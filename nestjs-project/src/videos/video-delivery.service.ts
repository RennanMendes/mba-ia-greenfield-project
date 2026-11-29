import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { VideoNotReadyException } from '../common/exceptions/domain.exception';
import videoConfig from '../config/video.config';
import { StorageService } from '../storage/storage.service';
import { buildContentDisposition } from './content-disposition.util';
import { DeliveryUrlResponseDto } from './dto/delivery-url-response.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

/**
 * Hands out short-lived presigned URLs so the heavy traffic goes straight to
 * the storage (which serves `Range` requests), while authorization is still
 * decided per request here (phase-03-videos/TD-08).
 */
@Injectable()
export class VideoDeliveryService {
  constructor(
    private readonly videosService: VideosService,
    private readonly storageService: StorageService,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async getStreamUrl(
    requester: JwtPayload | undefined,
    publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    const video = await this.findReadyVideo(requester, publicId);
    return this.toResponse(
      await this.storageService.presignGet(video.storage_key),
    );
  }

  async getDownloadUrl(
    requester: JwtPayload | undefined,
    publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    const video = await this.findReadyVideo(requester, publicId);
    return this.toResponse(
      await this.storageService.presignGet(video.storage_key, {
        contentDisposition: buildContentDisposition(video.original_filename),
      }),
    );
  }

  async getThumbnailUrl(
    requester: JwtPayload | undefined,
    publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    const video = await this.findReadyVideo(requester, publicId);
    return this.toResponse(
      await this.storageService.presignGet(video.thumbnail_key as string),
    );
  }

  /** Visibility is decided by `findReadableOrFail`; only the owner reaches a non-ready video here. */
  private async findReadyVideo(
    requester: JwtPayload | undefined,
    publicId: string,
  ): Promise<Video> {
    const { video } = await this.videosService.findReadableOrFail(
      requester,
      publicId,
    );
    if (video.status !== VideoStatus.READY || !video.thumbnail_key) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  private toResponse(url: string): DeliveryUrlResponseDto {
    return { url, expires_in: this.config.urlTtlSeconds };
  }
}
