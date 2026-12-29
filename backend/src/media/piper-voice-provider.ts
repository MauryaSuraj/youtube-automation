import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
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
import { requireVoiceAudio, voiceHttp, voiceTimeoutMs } from './voice-http';

@Injectable()
export class PiperVoiceProvider implements NeuralVoiceGenerationProvider {
  readonly name = 'piper';

  async healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }> {
    if (process.env.PIPER_HTTP_URL?.trim()) {
      try { const model = await this.remoteModel();
        if (normalizeVoiceLanguage(model.language) !== 'hi-IN') throw new Error('Remote voice is not Hindi');
        return { status: 'healthy', detail: 'Local CPU neural voice: '+model.model+' · available: '+model.voices.join(', ')+(model.busy?' · Currently recording; wait before retrying.':'') };
      } catch (error) { return { status: 'unhealthy', detail: error instanceof Error ? error.message : String(error) }; }
    }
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
    if (process.env.PIPER_HTTP_URL?.trim()) {
      try { return normalizeVoiceLanguage((await this.remoteModel()).language) === normalizeVoiceLanguage(language); } catch { return false; }
    }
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
    const remote = process.env.PIPER_HTTP_URL?.trim();
    const info=remote?await this.remoteModel():undefined;
    if (info?.busy) throw new ConflictException('Piper is already recording. Wait until the voice service is idle before retrying.');
    if (!remote) {
      const health = await this.healthCheck();
      if (health.status !== 'healthy') throw new ServiceUnavailableException(health.detail ?? 'Piper unavailable');
    }
    if (request.voiceModelPath && request.voiceModelPath !== process.env.PIPER_VOICE_MODEL_PATH) {
      throw new ServiceUnavailableException('Piper voice model must match the configured model');
    }
    if (info ? normalizeVoiceLanguage(info.language) !== 'hi-IN' || normalizeVoiceLanguage(request.language) !== 'hi-IN' : !(await this.supportsLanguage(request.language))) {
      throw new ServiceUnavailableException(`Configured Piper voice does not support ${request.language}`);
    }

    const executable = process.env.PIPER_EXECUTABLE_PATH!;
    const voice=request.speaker??'default';
    if((info&&!info.voices.includes(voice))||(!remote&&voice!=='default'))throw new ServiceUnavailableException('Voice '+voice+' is not installed. Start the multi-voice Piper service with the downloaded Hindi models.');
    const model = info ? (voice==='default'?info.model:voice+'.onnx') : request.voiceModelPath ?? process.env.PIPER_VOICE_MODEL_PATH!;
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = `channels/shared/audio/${randomUUID()}.wav`;
    const destination = path.resolve(storageRoot, relativePath);
    await fs.mkdir(path.dirname(destination), { recursive: true });

    try {
      if (remote) {
        const buffer=await voiceHttp('Piper','synthesis',remote.replace(/\/$/,'')+'/synthesize',voiceTimeoutMs('PIPER_TIMEOUT_MS',180_000),async response=>{
          requireVoiceAudio(response,'Piper');
          return Buffer.from(await response.arrayBuffer());
        },{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:request.text,voice})});
        if(buffer.length<44||buffer.length>50*1024*1024||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WAVE')throw new ServiceUnavailableException('Piper returned invalid WAV audio');
        await fs.writeFile(destination,buffer);
      } else await this.runPiper(executable, model, request.text, destination);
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
    } catch (error) { await fs.rm(destination,{force:true});throw error; }
  }

  async remoteModel(): Promise<{language:string;model:string;voices:string[];busy:boolean}> {
    return voiceHttp('Piper','health check',process.env.PIPER_HTTP_URL!.trim().replace(/\/$/,'')+'/health',voiceTimeoutMs('VOICE_HTTP_HEALTH_TIMEOUT_MS',10_000),async response=>{
      if(!response.ok)throw new ServiceUnavailableException('Local Piper service unavailable. Check the voice container logs.');
      const value=await response.json() as {language?:unknown;model?:unknown;voices?:unknown;busy?:unknown};
      if(typeof value.language!=='string'||typeof value.model!=='string')throw new ServiceUnavailableException('Invalid Piper health response');
      return {language:value.language,model:value.model,voices:Array.isArray(value.voices)?value.voices.filter((v):v is string=>typeof v==='string'):['default'],busy:value.busy===true};
    });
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
