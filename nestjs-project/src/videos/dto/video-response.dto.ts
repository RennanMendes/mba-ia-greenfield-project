import { ApiProperty } from '@nestjs/swagger';
import { Video, VideoStatus } from '../entities/video.entity';

export class VideoChannelDto {
  @ApiProperty({ example: 'maria_silva' })
  nickname: string;

  @ApiProperty({ example: 'Maria Silva' })
  name: string;
}

export class VideoResponseDto {
  @ApiProperty({ example: 'aB3dE5gH7jK' })
  public_id: string;

  @ApiProperty({ example: 'Aula 1' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({
    description:
      'Failure reason; only populated for the owner of a failed video',
    nullable: true,
    type: String,
    example: null,
  })
  failure_reason: string | null;

  @ApiProperty({ nullable: true, type: Number, example: 125.4 })
  duration_seconds: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 1920 })
  width: number | null;

  @ApiProperty({ nullable: true, type: Number, example: 1080 })
  height: number | null;

  @ApiProperty({ example: 10485760 })
  size_bytes: number;

  @ApiProperty({ example: 'video/mp4' })
  mime_type: string;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ format: 'date-time' })
  created_at: string;
}

export function toVideoResponse(
  video: Video,
  isOwner: boolean,
): VideoResponseDto {
  return {
    public_id: video.public_id,
    title: video.title,
    status: video.status,
    failure_reason: isOwner ? video.failure_reason : null,
    duration_seconds: video.duration_seconds,
    width: video.width,
    height: video.height,
    size_bytes: video.size_bytes,
    mime_type: video.mime_type,
    channel: { nickname: video.channel.nickname, name: video.channel.name },
    created_at: video.created_at.toISOString(),
  };
}
