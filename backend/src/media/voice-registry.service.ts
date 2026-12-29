import { IndicParlerVoiceProvider } from './indic-parler-voice-provider';
import { ParlerSpeakers } from '../episode/voice-direction';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { EspeakVoiceProvider } from './espeak-voice-provider';
import { PiperVoiceProvider } from './piper-voice-provider';
import { VoiceGenerationProvider } from './providers';
import { normalizeVoiceLanguage } from './voice-language';

@Injectable()
export class VoiceRegistryService {
  constructor(private readonly espeak: EspeakVoiceProvider, private readonly piper: PiperVoiceProvider,private readonly parler:IndicParlerVoiceProvider) {}

  async select(language: string, name = process.env.VOICE_PROVIDER?.trim() || 'espeak-ng'): Promise<VoiceGenerationProvider> {
    const locale = normalizeVoiceLanguage(language);
    const provider = name === 'espeak-ng' ? this.espeak : name === 'piper' ? this.piper : name==='indic-parler'?this.parler:undefined;
    if (!provider) throw new ServiceUnavailableException(`Unsupported voice provider: ${name}`);
    if(name==='indic-parler'&&locale!=='hi-IN')throw new ServiceUnavailableException('Indic Parler Studio supports Hindi');
    const health = await provider.healthCheck();
    if (health.status !== 'healthy') throw new ServiceUnavailableException(health.detail ?? `${name} unavailable`);
    if (provider === this.piper && !(await this.piper.supportsLanguage(locale))) {
      throw new ServiceUnavailableException(`Configured Piper voice does not support ${locale}`);
    }
    return provider;
  }

  async requireSpeakers(providerName:string,voices:string[]){
    if(providerName==='indic-parler'){if(voices.some(v=>!ParlerSpeakers.some(p=>p===v)))throw new ServiceUnavailableException('Assign Indic Parler voices to all speakers before recording.');return;}
    if(providerName!=='piper')return;
    if(!process.env.PIPER_HTTP_URL?.trim()){
      if(voices.some(v=>v!=='default'))throw new ServiceUnavailableException('Separate character voices require the local Piper HTTP service.');
      return;
    }
    const model=await this.piper.remoteModel();
    const missing=[...new Set(voices)].filter(v=>!model.voices.includes(v));
    if(missing.length)throw new ServiceUnavailableException('Missing Hindi Piper voices: '+missing.join(', ')+'. Run scripts/setup-hindi-voices.ps1 and restart Piper.');
  }

  async health(language: string, name=process.env.VOICE_PROVIDER?.trim() || 'espeak-ng'): Promise<{ status: 'healthy' | 'unhealthy'; provider: string; detail?: string }> {
    try {
      await this.select(language, name);
      return { status: 'healthy', provider: name, detail:name==='espeak-ng'?'Preview-quality voice':(await (name==='indic-parler'?this.parler:this.piper).healthCheck()).detail };
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException) && !(error instanceof BadRequestException)) throw error;
      return { status: 'unhealthy', provider: name, detail: error.message };
    }
  }
}