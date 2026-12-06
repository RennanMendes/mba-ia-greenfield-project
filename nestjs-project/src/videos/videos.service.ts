import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { JwtPayload } from '../auth/auth.types';
import { ChannelsService } from '../channels/channels.service';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video, VideoStatus } from './entities/video.entity';
import { PUBLIC_ID_PATTERN } from './public-id.util';

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
  ) {}

  /**
   * Resolves a video the user owns. Unknown, malformed and foreign identifiers
   * all raise the same 404 so draft existence is never revealed.
   */
  async findOwnedOrFail(userId: string, publicId: string): Promise<Video> {
    if (!PUBLIC_ID_PATTERN.test(publicId)) {
      throw new VideoNotFoundException();
    }
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new VideoNotFoundException();
    }
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId, channel_id: channel.id },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  /**
   * Resolves a video for reading. A `ready` video is visible to everyone; any
   * other status only to its owner, and everybody else gets the same 404 as an
   * unknown identifier (phase-03-videos/TD-11).
   */
  async findReadableOrFail(
    requester: JwtPayload | undefined,
    publicId: string,
  ): Promise<{ video: Video; isOwner: boolean }> {
    if (!PUBLIC_ID_PATTERN.test(publicId)) {
      throw new VideoNotFoundException();
    }
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId },
      relations: { channel: true },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    const isOwner = !!requester && video.channel.user_id === requester.sub;
    if (video.status !== VideoStatus.READY && !isOwner) {
      throw new VideoNotFoundException();
    }
    return { video, isOwner };
  }
}
