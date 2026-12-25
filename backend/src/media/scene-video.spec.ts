import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { convertGeneratedWebm, renderVisualStory, validateSceneVideo } from './scene-video';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const testMedia = hasFfmpeg ? it : it.skip;

describe('real visual story media', () => {
  testMedia('converts a verified VP9 WebM to silent H.264 and rejects a too-short source', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ltx-webm-test-'));
    try {
      const source = path.join(root, 'source.webm'), output = path.join(root, 'output.mp4');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=120x160:rate=16:duration=2',
        '-c:v', 'libvpx-vp9', '-threads', '1', source]);
      await expect(convertGeneratedWebm(source, output, 3)).rejects.toThrow('Invalid generated WebM');
      await expect(fs.stat(output)).rejects.toThrow();
      await expect(convertGeneratedWebm(source, output, 2)).resolves.toMatchObject({ durationSeconds: 2, width: 120, height: 160, fps: 16 });
      await expect(validateSceneVideo(output, 2)).resolves.toMatchObject({ fps: 16 });
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  }, 30_000);
  testMedia('validates clips and exports an exact-duration, silent H.264 portrait video', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-story-test-'));
    try {
      for (const [name, size, fps] of [['a', '120x160', '24'], ['b', '160x120', '25']]) {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=' + size + ':rate=' + fps + ':duration=2',
          '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', path.join(root, name + '.mp4')]);
      }
      await expect(validateSceneVideo(path.join(root, 'a.mp4'), 2)).resolves.toMatchObject({ durationSeconds: 2, width: 120, height: 160 });
      await expect(validateSceneVideo(path.join(root, 'a.mp4'), 3)).rejects.toThrow();
      await fs.writeFile(path.join(root, 'invalid.mp4'), 'not a video');
      await expect(validateSceneVideo(path.join(root, 'invalid.mp4'), 1)).rejects.toThrow();
      const output = path.join(root, 'out.mp4');
      await renderVisualStory([{ videoPath: 'a.mp4', durationSeconds: 1 }, { videoPath: 'b.mp4', durationSeconds: 2 }],
        { width: 360, height: 640, fps: 30 }, root, output);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
        'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,nb_frames', '-of', 'json', output], { encoding: 'utf8' }));
      expect(probe.streams).toEqual([expect.objectContaining({
        codec_type: 'video', codec_name: 'h264', width: 360, height: 640, avg_frame_rate: '30/1', nb_frames: '90',
      })]);
      expect(Number(probe.format.duration)).toBe(3);
      execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', output, '-f', 'null', '-']);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  }, 30_000);
});
