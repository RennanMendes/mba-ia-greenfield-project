import { ApiProperty } from '@nestjs/swagger';

export class DeliveryUrlResponseDto {
  @ApiProperty({
    description: 'Presigned URL, signed against the public storage endpoint',
    example: 'http://localhost:8333/streamtube/videos/...?X-Amz-Signature=...',
  })
  url: string;

  @ApiProperty({ description: 'URL lifetime in seconds', example: 3600 })
  expires_in: number;
}
