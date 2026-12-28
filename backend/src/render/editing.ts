import { z } from 'zod';
import { createReadStream,createWriteStream,promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveStorageFile } from '../common/storage-path';
import { ambientBed,musicBlocks,SCORE_VERSION,ScoreMoodSchema,ScoreMood,ResolvedMood } from './adaptive-music';
const exec=promisify(execFile);
const TrackName=z.string().max(150).regex(/^[a-zA-Z0-9][a-zA-Z0-9 _.-]*\.(wav|mp3|ogg|m4a)$/i);
const Hash=z.string().regex(/^[a-f0-9]{64}$/);
export const EditingConfigSchema=z.object({music:TrackName.nullable().default(null),musicVolume:z.number().min(0).max(.3).default(.12),
  musicMode:z.enum(['fixed','adaptive']).default('fixed'),duckFixed:z.boolean().optional(),moodTracks:z.partialRecord(ScoreMoodSchema,TrackName).default({}),
  cue:TrackName.nullable().default(null),cueVolume:z.number().min(0).max(.35).default(.12),licensed:z.boolean().default(false),
  captions:z.boolean().default(true),transition:z.enum(['cut','fade']).default('cut'),animateStills:z.boolean().default(true)}).strict()
  .refine(x=>!(x.music||x.cue||Object.keys(x.moodTracks).length)||x.licensed,'Confirm rights to use selected audio')
  .refine(x=>x.musicMode==='adaptive'?!x.music:Object.keys(x.moodTracks).length===0,'Choose either adaptive or fixed music');
export const EditingSnapshotSchema=z.object({config:EditingConfigSchema,musicSha256:Hash.nullable(),cueSha256:Hash.nullable(),
  adaptiveVersion:z.literal(SCORE_VERSION).optional(),moodSha256:z.partialRecord(ScoreMoodSchema,Hash).default({})}).strict()
  .refine(s=>Boolean(s.config.music)===Boolean(s.musicSha256)&&Boolean(s.config.cue)===Boolean(s.cueSha256),'Editing snapshot track mismatch')
  .refine(s=>s.config.musicMode==='adaptive'?(s.adaptiveVersion===SCORE_VERSION&&Object.keys(s.config.moodTracks).sort().join()===Object.keys(s.moodSha256).sort().join()):(!s.adaptiveVersion&&!Object.keys(s.moodSha256).length),'Adaptive score snapshot mismatch');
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
  const moodSha256:EditingSnapshot['moodSha256']={};
  for(const [mood,name] of Object.entries(config.moodTracks))if(name)moodSha256[mood as ScoreMood]=(await audioFile(name)).sha;
  return {config,musicSha256:config.music?(await audioFile(config.music)).sha:null,cueSha256:config.cue?(await audioFile(config.cue)).sha:null,moodSha256,
    ...(config.musicMode==='adaptive'?{adaptiveVersion:SCORE_VERSION}:{})};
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
type MusicScene={durationSeconds:number;musicMood?:ResolvedMood};
export function hasEditingAudio(config:EditingConfig,sceneCount:number){
  return config.musicMode==='adaptive'||Boolean(config.music)||Boolean(config.cue&&sceneCount>1);
}
const SCORE_RATE=48000;
const safeExec=(args:string[])=>exec('ffmpeg',['-nostdin','-v','error','-xerror','-y',...args],{timeout:180000,maxBuffer:1024*1024});

/** Build one lossless, exact-length background bus. Sequential PCM processing
 * avoids opening hundreds of concurrent FFmpeg inputs on a small Docker host. */
async function adaptiveTrack(timeline:MusicScene[],snapshot:EditingSnapshot,work:string){
  const {config,moodSha256}=snapshot;
  const blocks=musicBlocks(timeline);
  if(!blocks.length)throw new Error('Cannot score an empty timeline');
  const sources=new Map<ScoreMood,string>();
  // Validate all mapped files against the preview's frozen hashes before use.
  for(const [mood,name] of Object.entries(config.moodTracks)){
    if(name)sources.set(mood as ScoreMood,(await audioFile(name,moodSha256[mood as ScoreMood])).file);
  }
  const pcm=path.join(work,'score.pcm');
  await fs.writeFile(pcm,'');
  for(const [index,block] of blocks.entries()){
    const d=block.durationSeconds,f=path.join(work,'part.pcm');
    let args:string[];
    if(block.mood==='silence'){
      args=['-f','lavfi','-i','anullsrc=r='+SCORE_RATE+':cl=stereo'];
    }else{
      let source=sources.get(block.mood);
      if(!source){
        source=path.join(work,block.mood+'.wav');
        await fs.writeFile(source,ambientBed(block.mood));
        sources.set(block.mood,source);
      }
      args=['-stream_loop','-1','-protocol_whitelist','file,pipe','-i',source];
    }
    const fadeIn=Math.min(index===0?.6:.45,d/3),fadeOut=Math.min(index===blocks.length-1?1:.55,d/3);
    const filter='aresample='+SCORE_RATE+',aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration='+d+
      ',asetpts=PTS-STARTPTS,afade=t=in:d='+fadeIn+',afade=t=out:st='+(d-fadeOut)+':d='+fadeOut;
    await safeExec([...args,'-map','0:a:0','-vn','-sn','-dn','-filter_threads','1','-af',filter,
      '-t',String(d),'-c:a','pcm_s16le','-ar',String(SCORE_RATE),'-ac','2','-f','s16le',f]);
    if((await fs.stat(f)).size!==d*SCORE_RATE*4)throw new Error('Score duration did not match planned timeline');
    await pipeline(createReadStream(f),createWriteStream(pcm,{flags:'a'}));
    await fs.rm(f);
  }
  return pcm;
}

/** Solo sample of the saved mood mapping, before dialogue ducking and mix gain. */
export async function previewMood(mood:ScoreMood,value:unknown):Promise<Buffer>{
  const snapshot=await freezeEditing(value);
  const work=await fs.mkdtemp(path.join(os.tmpdir(),'creator-score-preview-'));
  try{
    const pcm=await adaptiveTrack([{durationSeconds:8,musicMood:mood}],snapshot,work);
    const wav=path.join(work,'preview.wav');
    await safeExec(['-f','s16le','-ar',String(SCORE_RATE),'-ac','2','-i',pcm,'-c:a','pcm_s16le',wav]);
    return await fs.readFile(wav);
  }finally{await fs.rm(work,{recursive:true,force:true});}
}

/** Licensed library or original local ambient beds; preserve video stream,
 * duration and speech. Adaptive music is dynamically ducked by the existing
 * narration/SFX bus. Fixed tracks may opt into the same ducking; legacy settings retain prior behavior. */
export async function mixEditingAudio(input:string,output:string,timeline:MusicScene[],hasNarration:boolean,snapshot:EditingSnapshot){
  const parsed=EditingSnapshotSchema.parse(snapshot);
  const {config,musicSha256,cueSha256}=parsed,adaptive=config.musicMode==='adaptive';
  const duck=adaptive||Boolean(config.music&&config.duckFixed);
  const duration=timeline.reduce((sum,s)=>sum+s.durationSeconds,0),cueCount=config.cue?Math.max(0,timeline.length-1):0;
  if(!hasEditingAudio(config,timeline.length)){await exec('ffmpeg',['-v','error','-y','-i',input,'-c','copy','-movflags','+faststart',output],{timeout:120000});return;}
  const work=adaptive?await fs.mkdtemp(path.join(path.dirname(path.resolve(output)),'score-')):undefined;
  try{
    const args=['-v','error','-xerror','-y','-protocol_whitelist','file,pipe','-i',input];const filters:string[]=[],tracks:string[]=[];
    if(hasNarration){
      const voice='[0:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration='+duration;
      filters.push(duck?voice+',asplit=2[voice][sidechain]':voice+'[voice]');tracks.push('[voice]');
    }
    let index=1;
    if(adaptive){
      const score=await adaptiveTrack(timeline,parsed,work!);
      args.push('-f','s16le','-ar',String(SCORE_RATE),'-ac','2','-i',score);
      filters.push(`[${index++}:a:0]aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${config.musicVolume}[bed]`);
      filters.push(hasNarration?'[bed][sidechain]sidechaincompress=threshold=0.025:ratio=6:attack=25:release=650:makeup=1[music]':'[bed]anull[music]');
      tracks.push('[music]');
    }else if(config.music){
      const music=await audioFile(config.music,musicSha256);
      args.push('-stream_loop','-1','-protocol_whitelist','file,pipe','-i',music.file);
      filters.push(`[${index++}:a:0]aresample=48000,atrim=duration=${duration},volume=${config.musicVolume},afade=t=in:d=0.2,afade=t=out:st=${Math.max(0,duration-.5)}:d=0.5${duck?'[bed]':'[music]'}`);
      if(duck)filters.push(hasNarration?'[bed][sidechain]sidechaincompress=threshold=0.025:ratio=6:attack=25:release=650:makeup=1[music]':'[bed]anull[music]');tracks.push('[music]');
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
    filters.push(origin+(adaptive?',alimiter=limit=0.95:level=0:latency=1':',alimiter=limit=0.95')+',apad,atrim=duration='+duration+'[mix]');
    args.push('-filter_complex_threads','1','-filter_complex',filters.join(';'),'-map','0:v:0','-map','[mix]','-c:v','copy','-c:a','aac','-b:a','160k','-t',String(duration),'-movflags','+faststart',output);
    await exec('ffmpeg',args,{timeout:180000,maxBuffer:1024*1024});
  }finally{if(work)await fs.rm(work,{recursive:true,force:true});}
}
