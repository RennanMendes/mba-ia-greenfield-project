import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { InitUploadDto } from './dto/init-upload.dto';
import { InitUploadResponseDto } from './dto/init-upload-response.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { PresignPartsDto } from './dto/presign-parts.dto';
import {
  PresignPartsResponseDto,
  UploadedPartsResponseDto,
} from './dto/upload-parts-response.dto';
import { DeliveryUrlResponseDto } from './dto/delivery-url-response.dto';
import { VideoResponseDto, toVideoResponse } from './dto/video-response.dto';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoUploadsService } from './video-uploads.service';
import { VideosService } from './videos.service';

const DELIVERY_AUTH_HEADER = {
  name: 'Authorization',
  required: false,
  description:
    'Optional Bearer token; identifies the owner, who can ask for a video that is not ready (409).',
};

@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videoUploadsService: VideoUploadsService,
    private readonly videosService: VideosService,
    private readonly videoDeliveryService: VideoDeliveryService,
  ) {}

  @Post('uploads')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Validates the declared file, creates the video as a draft (status `uploading`) in the caller channel and opens a multipart upload. The client then uploads each part directly to the storage using presigned URLs.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created; returns the part plan',
    type: InitUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation error',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 413,
    description: 'Declared size exceeds 10 GiB (FILE_TOO_LARGE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 415,
    description: 'Unsupported video type (UNSUPPORTED_VIDEO_TYPE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  initUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InitUploadDto,
  ): Promise<InitUploadResponseDto> {
    return this.videoUploadsService.initUpload(user.sub, dto);
  }

  @Post(':publicId/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Presign upload parts',
    description:
      'Returns a presigned PUT URL for each requested part number. The client uploads the part bytes directly to the storage and keeps the returned ETag for the completion call.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URLs',
    type: PresignPartsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid part_numbers',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not owned by the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not in uploading state (INVALID_VIDEO_STATE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  presignParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: PresignPartsDto,
  ): Promise<PresignPartsResponseDto> {
    return this.videoUploadsService.presignParts(user.sub, publicId, dto);
  }

  @Get(':publicId/upload/parts')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List uploaded parts',
    description:
      'Lists the parts already stored for an open upload, so an interrupted upload can resume without resending them.',
  })
  @ApiResponse({
    status: 200,
    description: 'Stored parts',
    type: UploadedPartsResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not owned by the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not in uploading state (INVALID_VIDEO_STATE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  listUploadedParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadedPartsResponseDto> {
    return this.videoUploadsService.listUploadedParts(user.sub, publicId);
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Confirms that all parts were uploaded. The server verifies the stored parts (ListParts) and the final object size (HeadObject), then moves the video to processing and enqueues the background job.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload accepted; the video is being processed',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation error',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not owned by the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not in uploading state (INVALID_VIDEO_STATE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 422,
    description:
      'Stored parts do not match the declaration (UPLOAD_INCOMPLETE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<CompleteUploadResponseDto> {
    return this.videoUploadsService.completeUpload(user.sub, publicId, dto);
  }

  @Delete(':publicId/upload')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Abort the upload',
    description:
      'Aborts the multipart upload in the storage and discards the draft video.',
  })
  @ApiResponse({ status: 204, description: 'Upload aborted' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not owned by the caller',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not in uploading state (INVALID_VIDEO_STATE)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async abortUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<void> {
    await this.videoUploadsService.abortUpload(user.sub, publicId);
  }

  @Get(':publicId')
  @OptionalAuth()
  @ApiHeader({
    name: 'Authorization',
    required: false,
    description:
      'Optional Bearer token. It identifies the owner, who can also read videos that are not ready yet; an invalid token is treated as anonymous.',
  })
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the video resource identified by its public URL id. Anyone can read a ready video; any other status is visible only to the owner (404 for everybody else).',
  })
  @ApiResponse({
    status: 200,
    description: 'The video',
    type: VideoResponseDto,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready and the caller is not the owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getVideo(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<VideoResponseDto> {
    const { video, isOwner } = await this.videosService.findReadableOrFail(
      user,
      publicId,
    );
    return toVideoResponse(video, isOwner);
  }

  @Get(':publicId/stream')
  @OptionalAuth()
  @ApiHeader(DELIVERY_AUTH_HEADER)
  @ApiOperation({
    summary: 'Get a streaming URL',
    description:
      'Returns a presigned URL for in-browser playback. The storage serves Range requests, so the player does not need the whole file.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URL',
    type: DeliveryUrlResponseDto,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready and the caller is not the owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'The owner asked for a video that is not ready (VIDEO_NOT_READY)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  getStreamUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    return this.videoDeliveryService.getStreamUrl(user, publicId);
  }

  @Get(':publicId/download')
  @OptionalAuth()
  @ApiHeader(DELIVERY_AUTH_HEADER)
  @ApiOperation({
    summary: 'Get a download URL',
    description:
      'Returns a presigned URL that forces a file download (Content-Disposition: attachment) with the original file name.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URL',
    type: DeliveryUrlResponseDto,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready and the caller is not the owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'The owner asked for a video that is not ready (VIDEO_NOT_READY)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  getDownloadUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    return this.videoDeliveryService.getDownloadUrl(user, publicId);
  }

  @Get(':publicId/thumbnail')
  @OptionalAuth()
  @ApiHeader(DELIVERY_AUTH_HEADER)
  @ApiOperation({
    summary: 'Get the thumbnail URL',
    description: 'Returns a presigned URL for the generated JPEG thumbnail.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URL',
    type: DeliveryUrlResponseDto,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready and the caller is not the owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description:
      'The owner asked for a video that is not ready (VIDEO_NOT_READY)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  getThumbnailUrl(
    @CurrentUser() user: JwtPayload | undefined,
    @Param('publicId') publicId: string,
  ): Promise<DeliveryUrlResponseDto> {
    return this.videoDeliveryService.getThumbnailUrl(user, publicId);
  }
}
