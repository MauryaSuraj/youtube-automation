import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const execute = promisify(execFile);
export const MAX_SCENE_VIDEO_BYTES = 50 * 1024 * 1024;

async function binary(command: string, args: string[], timeout = 120_000): Promise<string> {
  const result = await execute(command, args, { timeout, maxBuffer: 1024 * 1024 });
  return result.stdout;
}

async function probeVideo(file: string, requiredSeconds: number, webm = false) {
  const probe = JSON.parse(await binary('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,width,height,duration,avg_frame_rate',
    '-of', 'json', file,
  ], 15_000)) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; duration?: string; avg_frame_rate?: string }>;
  };
  const video = probe.streams?.filter(stream => stream.codec_type === 'video') ?? [];
  const stream = video[0];
  const durationSeconds = Number(stream?.duration ?? probe.format?.duration);
  const width = stream?.width ?? 0;
  const height = stream?.height ?? 0;
  const [num, den] = (stream?.avg_frame_rate ?? '').split('/').map(Number);
  const fps = num / den;
  const formats = probe.format?.format_name?.split(',') ?? [];
  if (!(webm ? formats.includes('webm') : formats.includes('mp4')) || video.length !== 1 ||
      !(webm ? ['vp8', 'vp9', 'av1'].includes(stream?.codec_name ?? '') : stream?.codec_name === 'h264') || width < 16 || height < 16 || width > 3840 || height > 3840 ||
      width * height > 8_294_400 || !Number.isFinite(fps) || fps < 1 || fps > 60 ||
      !Number.isFinite(durationSeconds) || durationSeconds < requiredSeconds || durationSeconds > 60) {
    throw new Error(webm ? 'Invalid generated WebM video' : 'Use an H.264 MP4 (up to 4K, 1–60 fps, max 60 seconds) at least as long as the planned scene');
  }
  return { durationSeconds, width, height, fps };
}

export async function probeSceneVideo(file: string, requiredSeconds: number) {
  return probeVideo(file, requiredSeconds);
}

/** Normalize only a verified local generated WebM. Never label WebM bytes as MP4. */
export async function convertGeneratedWebm(input: string, output: string, requiredSeconds: number) {
  await probeVideo(input, requiredSeconds, true);
  try {
    await binary('ffmpeg', [
      '-v', 'error', '-xerror', '-n', '-threads', '1', '-protocol_whitelist', 'file,pipe',
      '-i', input, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1',
      '-c:v', 'libx264', '-threads', '2', '-preset', 'fast', '-crf', '18',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output,
    ]);
    if ((await fs.stat(output)).size > MAX_SCENE_VIDEO_BYTES) throw new Error('Converted clip exceeds 50 MB');
    return await validateSceneVideo(output, requiredSeconds);
  } catch (error) {
    await fs.rm(output, { force: true });
    throw error;
  }
}

export async function validateSceneVideo(file: string, requiredSeconds: number) {
  const info = await probeSceneVideo(file, requiredSeconds);
  // Decode to catch corrupt frames rather than trusting a filename or headers.
  await binary('ffmpeg', ['-v', 'error', '-xerror', '-threads', '1', '-protocol_whitelist', 'file,pipe',
    '-i', file, '-map', '0:v:0', '-an', '-f', 'null', '-']);
  return info;
}

/** Assemble actual clips, without narration, text overlays, or artificial motion. */
export async function renderVisualStory(
  clips: Array<{ videoPath?: string; durationSeconds: number }>,
  dimensions: { width: number; height: number; fps: number },
  publicDir: string,
  outputPath: string,
): Promise<void> {
  const { width, height, fps } = dimensions;
  const workDir = await fs.mkdtemp(path.join(path.dirname(outputPath), 'visual-segments-'));
  try {
    const names: string[] = [];
    for (const [index, clip] of clips.entries()) {
      if (!clip.videoPath) throw new Error('Visual story scene is missing its video clip');
      const input = path.join(publicDir, clip.videoPath);
      await probeSceneVideo(input, clip.durationSeconds);
      const name = 'segment-' + index + '.mp4';
      // Preserve framing, pad rather than crop. Match frame count and codec across segments.
      await binary('ffmpeg', [
        '-v', 'error', '-xerror', '-y', '-threads', '1', '-protocol_whitelist', 'file,pipe', '-i', input,
        '-map', '0:v:0', '-an', '-sn', '-dn', '-filter_threads', '1',
        '-vf', 'fps=' + fps + ',scale=' + width + ':' + height + ':force_original_aspect_ratio=decrease:force_divisible_by=2,pad=' +
          width + ':' + height + ':(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p',
        '-frames:v', String(clip.durationSeconds * fps), '-c:v', 'libx264', '-threads', '2',
        '-preset', 'fast', '-crf', '20', '-video_track_timescale', '90000', path.join(workDir, name),
      ]);
      names.push(name);
    }
    if (!names.length) throw new Error('No clips to render');
    const list = path.join(workDir, 'clips.txt');
    await fs.writeFile(list, names.map(name => "file '" + name + "'").join('\n') + '\n', 'utf8');
    await binary('ffmpeg', ['-v', 'error', '-xerror', '-y', '-f', 'concat', '-safe', '1', '-i', list,
      '-map', '0:v:0', '-c', 'copy', '-movflags', '+faststart', outputPath]);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
