import { Injectable } from '@nestjs/common';
import { MediaError } from './media.errors';
import { describeProcessError, runProcess } from './process-runner';
import { SAFE_INPUT_OPTIONS } from './safe-input-options';

export interface MediaInfo {
  durationSeconds: number;
  width: number;
  height: number;
  formatName: string;
  videoCodec: string;
  audioCodec: string | null;
  bitRate: number | null;
  frameRate: number | null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  disposition?: { attached_pic?: number };
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: FfprobeStream[];
}

const PROBE_TIMEOUT_MS = 2 * 60 * 1000;

function parseFrameRate(value?: string): number | null {
  if (!value) return null;
  const [numerator, denominator] = value.split('/').map(Number);
  if (!numerator || !denominator) return null;
  return Math.round((numerator / denominator) * 100) / 100;
}

@Injectable()
export class MediaProbeService {
  /**
   * Reads container and stream metadata with `ffprobe`. `input` is a local
   * path or an HTTP URL (presigned URLs are read with Range requests, so only
   * the needed part of the file is fetched).
   */
  async probe(input: string): Promise<MediaInfo> {
    let output: FfprobeOutput;
    try {
      const { stdout } = await runProcess(
        'ffprobe',
        [
          '-v',
          'error',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          ...SAFE_INPUT_OPTIONS,
          input,
        ],
        { timeoutMs: PROBE_TIMEOUT_MS },
      );
      output = JSON.parse(stdout) as FfprobeOutput;
    } catch (error) {
      const detail = describeProcessError(error);
      throw new MediaError('PROBE_FAILED', `ffprobe failed: ${detail}`);
    }

    const streams = output.streams ?? [];
    const video = streams.find(
      (stream) =>
        stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1,
    );
    if (!video) {
      throw new MediaError('NO_VIDEO_STREAM', 'The file has no video stream');
    }
    const audio = streams.find((stream) => stream.codec_type === 'audio');

    return {
      durationSeconds: Number(output.format?.duration ?? 0),
      width: video.width ?? 0,
      height: video.height ?? 0,
      formatName: output.format?.format_name ?? '',
      videoCodec: video.codec_name ?? '',
      audioCodec: audio?.codec_name ?? null,
      bitRate: output.format?.bit_rate ? Number(output.format.bit_rate) : null,
      frameRate: parseFrameRate(video.avg_frame_rate),
    };
  }
}
