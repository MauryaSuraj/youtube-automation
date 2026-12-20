import { ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';

export function measureAudio(filePath: string): Promise<{ durationSeconds: number; sampleRate: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', [
      '-v', 'error', '-select_streams', 'a:0', '-show_entries',
      'format=duration:stream=sample_rate', '-of', 'json', filePath,
    ], { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new ServiceUnavailableException(`Audio measurement failed: ${stderr.trim()}`));
        return;
      }
      try {
        const probe = JSON.parse(stdout) as { format?: { duration?: string }; streams?: Array<{ sample_rate?: string }> };
        const durationSeconds = Number(probe.format?.duration);
        const sampleRate = Number(probe.streams?.[0]?.sample_rate);
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 ||
            !Number.isInteger(sampleRate) || sampleRate <= 0) throw new Error('Invalid audio metadata');
        resolve({ durationSeconds, sampleRate });
      } catch (error) {
        reject(new ServiceUnavailableException(`Audio measurement failed: ${error instanceof Error ? error.message : 'invalid output'}`));
      }
    });
  });
}