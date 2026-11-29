import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '../media/process-runner';

export async function createTempDir(prefix = 'media-'): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Generates a small MP4 (video + audio) with ffmpeg's lavfi sources. */
export async function createTestVideo(
  outputPath: string,
  seconds = 10,
): Promise<string> {
  await runProcess('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc=duration=${seconds}:size=320x240:rate=10`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    outputPath,
  ]);
  return outputPath;
}

/** Generates an audio-only file (no video stream). */
export async function createTestAudio(outputPath: string): Promise<string> {
  await runProcess('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=2',
    '-c:a',
    'aac',
    outputPath,
  ]);
  return outputPath;
}

/**
 * Generates a noisy MP4 of at least a few MiB, so an upload needs more than
 * one multipart part when the part size is lowered to the 5 MiB minimum.
 */
export async function createLargeTestVideo(
  outputPath: string,
): Promise<string> {
  await runProcess(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=25:duration=8',
      '-vf',
      'noise=alls=50:allf=t',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-b:v',
      '8M',
      '-pix_fmt',
      'yuv420p',
      outputPath,
    ],
    { timeoutMs: 120000 },
  );
  return outputPath;
}

/**
 * Width and height of an image, read with plain ffprobe. Production code probes
 * with a container whitelist that deliberately rejects image formats, so tests
 * that inspect a generated thumbnail cannot use `MediaProbeService`.
 */
export async function readImageSize(
  imagePath: string,
): Promise<{ width: number; height: number }> {
  const { stdout } = await runProcess('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0:s=x',
    imagePath,
  ]);
  const [width, height] = stdout.trim().split('x').map(Number);
  return { width, height };
}
