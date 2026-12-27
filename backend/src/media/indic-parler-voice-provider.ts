import { Injectable,ServiceUnavailableException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { VoiceGenerationProvider,VoiceGenerationRequest } from './providers';
import { normalizeVoiceLanguage } from './voice-language';
import { ParlerSpeakers,EmotionSchema,PaceSchema } from '../episode/voice-direction';
import { measureAudio } from './audio-metadata';
import { requireVoiceAudio,voiceHttp,voiceTimeoutMs } from './voice-http';

@Injectable()
export class IndicParlerVoiceProvider implements VoiceGenerationProvider {
  readonly name='indic-parler';
  private url(){
    const url=process.env.INDIC_PARLER_HTTP_URL?.trim().replace(/\/$/,'');
    if(!url)throw new ServiceUnavailableException('Start the optional expressive-voice Docker profile and configure INDIC_PARLER_HTTP_URL.');
    return url;
  }
  async healthCheck():Promise<{status:'healthy'|'unhealthy';detail:string}>{
    try{
      const data=await voiceHttp('Indic Parler','health check',this.url()+'/health',voiceTimeoutMs('VOICE_HTTP_HEALTH_TIMEOUT_MS',10_000),async response=>{
        const data=await response.json() as {status?:string;detail?:string;language?:string;voices?:string[];busy?:boolean;elapsedSeconds?:number};
        if(!response.ok||data.status!=='healthy'||data.language!=='hi-IN'||!ParlerSpeakers.every(v=>data.voices?.includes(v)))throw new ServiceUnavailableException(data.detail??'Indic Parler is not ready');
        return data;
      });
      return {status:'healthy',detail:data.busy?'Model loaded; currently recording'+(typeof data.elapsedSeconds==='number'?' ('+data.elapsedSeconds+'s)':'')+'. Wait before retrying.':'Local Hindi expressive voice: Rohit, Divya, Aman, Rani'};
    }catch(e){return {status:'unhealthy',detail:e instanceof Error?e.message:String(e)}}
  }
  async generate(request:VoiceGenerationRequest){
    if(normalizeVoiceLanguage(request.language)!=='hi-IN')throw new ServiceUnavailableException('Indic Parler Studio currently supports Hindi.');
    const speaker=request.speaker??'parler-rohit';
    if(!ParlerSpeakers.some(v=>v===speaker))throw new ServiceUnavailableException('Select a Hindi Indic Parler voice: Rohit, Divya, Aman or Rani.');
    const text=request.text.trim();
    if(!text||text.length>600)throw new ServiceUnavailableException('Split long speech at sentence boundaries (maximum 600 characters per recording).');
    const emotion=EmotionSchema.parse(request.emotion??'neutral'),pace=PaceSchema.parse(request.pace??'normal');
    const root=process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage');
    const relativePath='channels/shared/audio/'+randomUUID()+'.wav',file=path.join(root,relativePath);
    await fs.mkdir(path.dirname(file),{recursive:true});
    try{
      const bytes=await voiceHttp('Indic Parler','synthesis',this.url()+'/synthesize',voiceTimeoutMs('INDIC_PARLER_TIMEOUT_MS',900_000),async response=>{
        requireVoiceAudio(response,'Indic Parler');
        return Buffer.from(await response.arrayBuffer());
      },{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,voice:speaker,emotion,pace})});
      if(bytes.length<44||bytes.length>12*1024*1024||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw new Error('Invalid Hindi WAV');
      await fs.writeFile(file,bytes);
      return {providerName:this.name,providerModel:speaker,relativePath,mimeType:'audio/wav',metadata:{...await measureAudio(file),speaker,emotion,pace,language:request.language}};
    }catch(e){await fs.rm(file,{force:true});throw e;}
  }
}
