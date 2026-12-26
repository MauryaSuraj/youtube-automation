import { z } from 'zod';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveStorageFile } from '../common/storage-path';
const exec=promisify(execFile);
const TrackName=z.string().max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]*\.(wav|mp3|ogg|m4a)$/i);
export const EditingConfigSchema=z.object({music:TrackName.nullable().default(null),musicVolume:z.number().min(0).max(.3).default(.12),
  cue:TrackName.nullable().default(null),cueVolume:z.number().min(0).max(.35).default(.12),licensed:z.boolean().default(false),
  captions:z.boolean().default(true),transition:z.enum(['cut','fade']).default('cut'),animateStills:z.boolean().default(true)}).strict()
  .refine(x=>!(x.music||x.cue)||x.licensed,'Confirm rights to use selected audio');
export const EditingSnapshotSchema=z.object({config:EditingConfigSchema,musicSha256:z.string().regex(/^[a-f0-9]{64}$/).nullable(),cueSha256:z.string().regex(/^[a-f0-9]{64}$/).nullable()}).strict()
  .refine(s=>Boolean(s.config.music)===Boolean(s.musicSha256)&&Boolean(s.config.cue)===Boolean(s.cueSha256),'Editing snapshot track mismatch');
export type EditingConfig=z.infer<typeof EditingConfigSchema>;
export type EditingSnapshot=z.infer<typeof EditingSnapshotSchema>;
export const defaultEditing=()=>EditingConfigSchema.parse({});
const root=()=>process.env.EDITING_AUDIO_PATH??path.resolve(process.cwd(),'../editing-audio');
async function audioFile(name:string,expected?:string|null){
  const file=await resolveStorageFile(root(),TrackName.parse(name));
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size>100*1024*1024)throw new Error('Audio track must be a file under 100 MB');
  const sha=createHash('sha256').update(await fs.readFile(file)).digest('hex');
  if(expected&&sha!==expected)throw new Error('Audio library file changed after preview; restart and review a new preview');
  return {file,sha};
}
export async function audioLibrary(){
  try{return (await fs.readdir(root(),{withFileTypes:true})).filter(e=>e.isFile()&&TrackName.safeParse(e.name).success).map(e=>e.name).sort();}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
}
export async function freezeEditing(value:unknown):Promise<EditingSnapshot>{
  const config=EditingConfigSchema.parse(value??{});
  return {config,musicSha256:config.music?(await audioFile(config.music)).sha:null,cueSha256:config.cue?(await audioFile(config.cue)).sha:null};
}
export function captionCues(text:string,duration:number){
  const words=text.trim().split(/\s+/u).filter(Boolean);if(!words.length||duration<=0)return [];
  const result:Array<{text:string;start:number;end:number}>=[];
  let cursor=0;
  while(cursor<words.length){
    const limit=Math.min(cursor+6,words.length);let end=limit;
    // Prefer a complete sentence or clause. Never split an individual Hindi word.
    for(let i=limit;i>cursor;i--)if(/[।!?…]$|\.$/u.test(words[i-1])){end=i;break;}
    if(end===limit)for(let i=limit;i>cursor+1;i--)if(/[,;:]$/u.test(words[i-1])){end=i;break;}
    result.push({text:words.slice(cursor,end).join(' '),start:duration*cursor/words.length,end:duration*end/words.length});
    cursor=end;
  }
  return result;
}
/** Local licensed audio only; keep original video stream and exact timeline length. */
export async function mixEditingAudio(input:string,output:string,timeline:{durationSeconds:number}[],hasNarration:boolean,snapshot:EditingSnapshot){
  const {config,musicSha256,cueSha256}=EditingSnapshotSchema.parse(snapshot);
  const duration=timeline.reduce((sum,s)=>sum+s.durationSeconds,0),cueCount=config.cue?Math.max(0,timeline.length-1):0;
  if(!config.music&&!cueCount){await exec('ffmpeg',['-v','error','-y','-i',input,'-c','copy','-movflags','+faststart',output],{timeout:120000});return;}
  const args=['-v','error','-xerror','-y','-protocol_whitelist','file,pipe','-i',input];const filters:string[]=[],tracks:string[]=[];
  if(hasNarration){filters.push('[0:a:0]aresample=48000,apad,atrim=duration='+duration+'[voice]');tracks.push('[voice]');}
  let index=1;
  if(config.music){
    const music=await audioFile(config.music,musicSha256);
    args.push('-stream_loop','-1','-protocol_whitelist','file,pipe','-i',music.file);
    filters.push(`[${index++}:a:0]aresample=48000,atrim=duration=${duration},volume=${config.musicVolume},afade=t=in:d=0.2,afade=t=out:st=${Math.max(0,duration-.5)}:d=0.5[music]`);tracks.push('[music]');
  }
  if(config.cue&&cueCount){
    const cue=await audioFile(config.cue,cueSha256);args.push('-protocol_whitelist','file,pipe','-i',cue.file);
    const sources=Array.from({length:cueCount},(_,i)=>'[cue-src'+i+']');
    if(cueCount>1)filters.push(`[${index}:a:0]asplit=${cueCount}${sources.join('')}`);
    let cursor=0;
    for(let i=0;i<cueCount;i++){cursor+=timeline[i].durationSeconds;
      filters.push(`${cueCount===1?'['+index+':a:0]':sources[i]}aresample=48000,atrim=duration=0.45,volume=${config.cueVolume},adelay=${Math.round(cursor*1000)}:all=1,apad,atrim=duration=${duration}[cue${i}]`);tracks.push('[cue'+i+']');}
  }
  const origin=tracks.length>1?`${tracks.join('')}amix=inputs=${tracks.length}:duration=longest:normalize=0`:tracks[0]+'anull';
  filters.push(origin+',alimiter=limit=0.95,apad,atrim=duration='+duration+'[mix]');
  args.push('-filter_complex_threads','1','-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a','aac','-b:a','160k','-t',String(duration),'-movflags','+faststart',output);
  await exec('ffmpeg',args,{timeout:180000,maxBuffer:1024*1024});
}
