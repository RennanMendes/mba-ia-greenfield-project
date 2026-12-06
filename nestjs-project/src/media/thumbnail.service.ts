import { Injectable } from '@nestjs/common';
import { THUMBNAIL } from '../videos/video.constants';
import { MediaError } from './media.errors';
import { describeProcessError, runProcess } from './process-runner';
import { SAFE_INPUT_OPTIONS } from './safe-input-options';

const THUMBNAIL_TIMEOUT_MS = 2 * 60 * 1000;

@Injectable()
export class ThumbnailService {
  /**
   * Extracts one frame at 10% of the video duration, scaled to the fixed
   * thumbnail size (letterboxed to keep the aspect ratio) and saved as JPEG.
   */
  async extractFrame(
    input: string,
    durationSeconds: number,
    outputPath: string,
  ): Promise<void> {
    const position = Math.max(0, durationSeconds * THUMBNAIL.POSITION_RATIO);
    const { WIDTH, HEIGHT } = THUMBNAIL;
    const filter = [
      `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`,
      `pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2`,
    ].join(',');

    try {
      await runProcess(
        'ffmpeg',
        [
          '-y',
          '-v',
          'error',
          ...SAFE_INPUT_OPTIONS,
          '-ss',
          position.toFixed(3),
          '-i',
          input,
          '-frames:v',
          '1',
          '-vf',
          filter,
          '-q:v',
          '2',
          outputPath,
        ],
        { timeoutMs: THUMBNAIL_TIMEOUT_MS },
      );
    } catch (error) {
      const detail = describeProcessError(error);
      throw new MediaError('THUMBNAIL_FAILED', `ffmpeg failed: ${detail}`);
    }
  }
}
