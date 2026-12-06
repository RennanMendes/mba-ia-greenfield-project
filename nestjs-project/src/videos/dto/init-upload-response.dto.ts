import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class InitUploadResponseDto {
  @ApiProperty({
    description: '11-character base62 identifier used in the video URL',
    example: 'aB3dE5gH7jK',
  })
  public_id: string;

  @ApiProperty({ example: 'aula 1' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.UPLOADING })
  status: VideoStatus;

  @ApiProperty({
    description: 'Size in bytes of every part except the last one',
    example: 67108864,
  })
  part_size_bytes: number;

  @ApiProperty({
    description: 'Number of parts the client must upload',
    example: 160,
  })
  total_parts: number;
}
