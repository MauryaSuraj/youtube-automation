import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  NeuralVoiceGenerationProvider,
  VoiceGenerationRequest,
  VoiceGenerationResult,
} from './providers';
import { normalizeVoiceLanguage } from './voice-language';
import { measureAudio } from './audio-metadata';

@Injectable()
export class PiperVoiceProvider implements NeuralVoiceGenerationProvider {
  readonly name = 'piper';

  async healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }> {
    const executable = process.env.PIPER_EXECUTABLE_PATH;
    const model = process.env.PIPER_VOICE_MODEL_PATH;
    if (!executable) {
      return { status: 'unhealthy', detail: 'PIPER_EXECUTABLE_PATH is not configured' };
    }
    if (!model) {
      return { status: 'unhealthy', detail: 'PIPER_VOICE_MODEL_PATH is not configured' };
    }
    try {
      await Promise.all([fs.access(executable), fs.access(model), fs.access(`${model}.json`)]);
      await new Promise<void>((resolve, reject) => {
        const child = spawn(executable, ['--help'], { stdio: 'ignore', windowsHide: true });
        child.on('error', reject);
        child.on('close', (code) => code === 0 ? resolve() : reject(new Error(`Piper exited with code ${code}`)));
      });
      if (!(await this.supportsLanguage('hi-IN'))) {
        return { status: 'unhealthy', detail: 'Configured Piper model is not a compatible Hindi voice' };
      }
      return { status: 'healthy' };
    } catch (error) {
      return {
        status: 'unhealthy',
        detail: error instanceof Error ? error.message : 'Piper files unavailable',
      };
    }
  }

  async supportsLanguage(language: string): Promise<boolean> {
    const model = process.env.PIPER_VOICE_MODEL_PATH;
    if (!model) return false;
    const config = JSON.parse(await fs.readFile(`${model}.json`, 'utf8')) as { language?: { code?: string } };
    if (!config.language?.code) return false;
    try {
      return normalizeVoiceLanguage(config.language.code) === normalizeVoiceLanguage(language);
    } catch {
      return false;
    }
  }

  async generate(request: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    const health = await this.healthCheck();
    if (health.status !== 'healthy') {
      throw new ServiceUnavailableException(health.detail ?? 'Piper unavailable');
    }
    if (request.voiceModelPath && request.voiceModelPath !== process.env.PIPER_VOICE_MODEL_PATH) {
      throw new ServiceUnavailableException('Piper voice model must match the configured model');
    }
    if (!(await this.supportsLanguage(request.language))) {
      throw new ServiceUnavailableException(`Configured Piper voice does not support ${request.language}`);
    }

    const executable = process.env.PIPER_EXECUTABLE_PATH!;
    const model = request.voiceModelPath ?? process.env.PIPER_VOICE_MODEL_PATH!;
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = `channels/shared/audio/${randomUUID()}.wav`;
    const destination = path.resolve(storageRoot, relativePath);
    await fs.mkdir(path.dirname(destination), { recursive: true });

    await this.runPiper(executable, model, request.text, destination);

    return {
      providerName: this.name,
      providerModel: path.basename(model),
      relativePath,
      mimeType: 'audio/wav',
      metadata: {
        language: request.language,
        speaker: request.speaker ?? null,
        ...await measureAudio(destination),
      },
    };
  }

  private runPiper(
    executable: string,
    model: string,
    text: string,
    outputPath: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, ['--model', model, '--output_file', outputPath], {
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
            `Piper failed with exit code ${code}: ${stderr.trim() || 'unknown error'}`,
          ));
        }
      });
      child.stdin.end(text);
    });
  }
}
