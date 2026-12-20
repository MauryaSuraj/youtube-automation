import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { EspeakVoiceProvider } from './espeak-voice-provider';
import { PiperVoiceProvider } from './piper-voice-provider';
import { VoiceGenerationProvider } from './providers';
import { normalizeVoiceLanguage } from './voice-language';

@Injectable()
export class VoiceRegistryService {
  constructor(private readonly espeak: EspeakVoiceProvider, private readonly piper: PiperVoiceProvider) {}

  async select(language: string, name = process.env.VOICE_PROVIDER?.trim() || 'espeak-ng'): Promise<VoiceGenerationProvider> {
    const locale = normalizeVoiceLanguage(language);
    const provider = name === 'espeak-ng' ? this.espeak : name === 'piper' ? this.piper : undefined;
    if (!provider) throw new ServiceUnavailableException(`Unsupported voice provider: ${name}`);
    const health = await provider.healthCheck();
    if (health.status !== 'healthy') throw new ServiceUnavailableException(health.detail ?? `${name} unavailable`);
    if (provider === this.piper && !(await this.piper.supportsLanguage(locale))) {
      throw new ServiceUnavailableException(`Configured Piper voice does not support ${locale}`);
    }
    return provider;
  }

  async health(language: string): Promise<{ status: 'healthy' | 'unhealthy'; provider: string; detail?: string }> {
    const name = process.env.VOICE_PROVIDER?.trim() || 'espeak-ng';
    try {
      await this.select(language, name);
      return { status: 'healthy', provider: name, ...(name === 'espeak-ng' ? { detail: 'Preview-quality voice' } : {}) };
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException) && !(error instanceof BadRequestException)) throw error;
      return { status: 'unhealthy', provider: name, detail: error.message };
    }
  }
}