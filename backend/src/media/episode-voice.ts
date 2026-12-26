import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import * as path from 'node:path';
import { SpeechPart } from '../episode/speech';
import { VoiceGenerationProvider, VoiceGenerationResult } from './providers';
import { resolveStorageFile } from '../common/storage-path';
import { measureAudio } from './audio-metadata';

/** Synthesize each approved speaker separately then concatenate standardized PCM audio.
 * No generated voices are silently substituted if one model is missing. */
export async function generateEpisodeVoice(provider:VoiceGenerationProvider,parts:SpeechPart[],language:string,root:string):Promise<VoiceGenerationResult>{
  if(!parts.length)throw new Error('No spoken parts');
  const files:string[]=[],segmentResults:VoiceGenerationResult[]=[];
  const relativePath='channels/shared/audio/'+randomUUID()+'.wav',output=path.resolve(root,relativePath);
  await fs.mkdir(path.dirname(output),{recursive:true});
  try{
    for(const part of parts){
      const generated=await provider.generate({text:part.spokenText??part.text,language,speaker:provider.name==='piper'||provider.name==='indic-parler'?(part.voiceModel??'default'):undefined,emotion:part.emotion,pace:part.pace});
      const file=await resolveStorageFile(root,generated.relativePath);
      files.push(file);segmentResults.push(generated);
    }
    const args=['-v','error','-y',...files.flatMap(f=>['-i',f])];
    const filters=files.map((_,i)=>'['+i+':a]aresample=22050,aformat=sample_fmts=s16:channel_layouts=mono[a'+i+'];').join('');
    const concat=files.map((_,i)=>'[a'+i+']').join('')+'concat=n='+files.length+':v=0:a=1[out]';
    await promisify(execFile)('ffmpeg',[...args,'-filter_complex',filters+concat,'-map','[out]','-c:a','pcm_s16le',output],{timeout:60000,maxBuffer:65536});
    return {providerName:provider.name,providerModel:'episode-speakers',relativePath,mimeType:'audio/wav',metadata:{
      ...await measureAudio(output),sha256:createHash('sha256').update(await fs.readFile(output)).digest('hex'),language,speakers:parts.map((part,i)=>({speaker:part.speaker,voiceModel:segmentResults[i].providerModel??null,text:part.text,spokenText:part.spokenText??part.text,emotion:part.emotion??null,pace:part.pace??null,durationSeconds:segmentResults[i].metadata.durationSeconds??null}))}};
  }catch(error){await fs.rm(output,{force:true});throw error}
  finally{await Promise.all(files.map(f=>fs.rm(f,{force:true})))}
}
