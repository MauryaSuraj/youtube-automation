import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
/** PCM silence is intentional for shots that contain no spoken words, not a TTS fallback. */
export function silentWav(seconds:number):Buffer{
  if(!Number.isInteger(seconds)||seconds<1||seconds>30)throw new Error('Silent shot duration must be 1–30 seconds');
  const samples=16000*seconds,buffer=Buffer.alloc(44+samples*2);
  buffer.write('RIFF',0);buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
  buffer.writeUInt32LE(16000,24);buffer.writeUInt32LE(32000,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);
  buffer.write('data',36);buffer.writeUInt32LE(samples*2,40);
  return buffer;
}
export async function writeSilentShot(seconds:number,root:string){
  const data=silentWav(seconds),relativePath='channels/shared/audio/'+randomUUID()+'.wav';
  const file=path.join(root,relativePath);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,data,{flag:'wx'});
  const sha256=createHash('sha256').update(data).digest('hex');
  return {providerName:'episode-silence',providerModel:'pcm-silence',relativePath,mimeType:'audio/wav',metadata:{durationSeconds:seconds,sampleRate:16000,intentionalSilence:true,sha256}};
}
