import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import * as path from 'node:path';
import { SpeechPart } from '../episode/speech';
import { VoiceGenerationProvider, VoiceGenerationResult } from './providers';
import { resolveStorageFile } from '../common/storage-path';
import { measureAudio } from './audio-metadata';

// Prefer sentence boundaries, then word boundaries. Never truncate approved dialogue.
export function splitSpeechText(text:string,limit=600):string[]{
  const words=text.trim().split(/\s+/u).filter(Boolean),chunks:string[]=[];
  for(let i=0;i<words.length;){
    if(words[i].length>limit)throw new Error('A spoken word exceeds the voice provider limit; edit pronunciation.');
    let end=i,total=0,lastSentence=i;
    while(end<words.length&&total+words[end].length+(end>i?1:0)<=limit){
      total+=words[end].length+(end>i?1:0);end++;
      if(/[।!?…]$|\.$/u.test(words[end-1]))lastSentence=end;
    }
    if(end<words.length&&lastSentence>i)end=lastSentence;
    chunks.push(words.slice(i,end).join(' '));i=end;
  }
  return chunks;
}

/** Synthesize each approved speaker separately then concatenate standardized PCM audio.
 * No generated voices are silently substituted if one model is missing. */
export async function generateEpisodeVoice(provider:VoiceGenerationProvider,parts:SpeechPart[],language:string,root:string):Promise<VoiceGenerationResult>{
  if(!parts.length)throw new Error('No spoken parts');
  const files:string[]=[],segmentResults:Array<{providerModel?:string;durationSeconds:number}>=[];
  const relativePath='channels/shared/audio/'+randomUUID()+'.wav',output=path.resolve(root,relativePath);
  await fs.mkdir(path.dirname(output),{recursive:true});
  try{
    for(const part of parts){
      const chunks=provider.name==='indic-parler'?splitSpeechText(part.spokenText??part.text):[part.spokenText??part.text];
      if(!chunks.length||files.length+chunks.length>100)throw new Error('Split this long spoken scene into smaller shots.');
      let durationSeconds=0,providerModel:string|undefined;
      for(const text of chunks){
        const generated=await provider.generate({text,language,speaker:provider.name==='piper'||provider.name==='indic-parler'?(part.voiceModel??'default'):undefined,emotion:part.emotion,pace:part.pace});
        const file=await resolveStorageFile(root,generated.relativePath);
        files.push(file);durationSeconds+=(await measureAudio(file)).durationSeconds;providerModel??=generated.providerModel;
      }
      segmentResults.push({providerModel,durationSeconds});
    }
    const args=['-v','error','-y',...files.flatMap(f=>['-i',f])];
    const filters=files.map((_,i)=>'['+i+':a]aresample=22050,aformat=sample_fmts=s16:channel_layouts=mono[a'+i+'];').join('');
    const concat=files.map((_,i)=>'[a'+i+']').join('')+'concat=n='+files.length+':v=0:a=1[out]';
    await promisify(execFile)('ffmpeg',[...args,'-filter_complex',filters+concat,'-map','[out]','-c:a','pcm_s16le',output],{timeout:60000,maxBuffer:65536});
    return {providerName:provider.name,providerModel:'episode-speakers',relativePath,mimeType:'audio/wav',metadata:{
      ...await measureAudio(output),sha256:createHash('sha256').update(await fs.readFile(output)).digest('hex'),language,speakers:parts.map((part,i)=>({speaker:part.speaker,voiceModel:segmentResults[i].providerModel??null,text:part.text,spokenText:part.spokenText??part.text,emotion:part.emotion??null,pace:part.pace??null,durationSeconds:segmentResults[i].durationSeconds}))}};
  }catch(error){await fs.rm(output,{force:true});throw error}
  finally{await Promise.all(files.map(f=>fs.rm(f,{force:true})))}
}
