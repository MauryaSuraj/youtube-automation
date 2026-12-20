import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  VoiceGenerationProvider,
  VoiceGenerationRequest,
  VoiceGenerationResult,
} from './providers';
import { normalizeVoiceLanguage } from './voice-language';
import { measureAudio } from './audio-metadata';

@Injectable()
export class EspeakVoiceProvider implements VoiceGenerationProvider {
  readonly name = 'espeak-ng';

  async healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }> {
    const executable = process.env.ESPEAK_EXECUTABLE_PATH ?? 'espeak-ng';
    try {
      await fs.access(executable);
      return { status: 'healthy' };
    } catch {
      return new Promise((resolve) => {
        const child = spawn(executable, ['--version'], { windowsHide: true });
        child.on('error', () => resolve({
          status: 'unhealthy',
          detail: `eSpeak NG executable unavailable: ${executable}`,
        }));
        child.on('exit', (code) => resolve(code === 0
          ? { status: 'healthy' }
          : { status: 'unhealthy', detail: `eSpeak NG exited with code ${code}` }));
      });
    }
  }

  async generate(request: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    const health = await this.healthCheck();
    if (health.status !== 'healthy') {
      throw new ServiceUnavailableException(health.detail ?? 'eSpeak NG unavailable');
    }

    const executable = process.env.ESPEAK_EXECUTABLE_PATH ?? 'espeak-ng';
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = `channels/shared/audio/${randomUUID()}.wav`;
    const destination = path.resolve(storageRoot, relativePath);
    await fs.mkdir(path.dirname(destination), { recursive: true });

    const voice = this.voiceForLanguage(request.language);
    await this.runEspeak(executable, voice, request.text, destination);

    return {
      providerName: this.name,
      providerModel: voice,
      relativePath,
      mimeType: 'audio/wav',
      metadata: {
        language: request.language,
        speaker: request.speaker ?? null,
        ...await measureAudio(destination),
      },
    };
  }

  private voiceForLanguage(language: string): string {
    return normalizeVoiceLanguage(language) === 'hi-IN' ? 'hi' : 'en';
  }

  private runEspeak(
    executable: string,
    voice: string,
    text: string,
    outputPath: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, [
        '-v',
        voice,
        '-s',
        process.env.ESPEAK_WORDS_PER_MINUTE ?? '150',
        '-w',
        outputPath,
        '--stdin',
      ], {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new ServiceUnavailableException(
            `eSpeak NG failed with exit code ${code}: ${stderr.trim() || 'unknown error'}`,
          ));
        }
      });
      child.stdin.end(text);
    });
  }
}
