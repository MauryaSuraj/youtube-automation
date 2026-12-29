import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { resolveStorageFile } from '../common/storage-path';
import { EditingConfig } from './editing';

const exec=promisify(execFile);
const sampleRate=48000;
type Cue={path:string;offsetSeconds:number;duration:number};
type Shot={
  sceneNumber:number;
  sceneTitle?:string;
  durationSeconds:number;
  imagePath?:string;
  audioPath?:string;
  videoPath?:string;
  cinematicClipDuration?:number;
  cameraDirection?:string|null;
  narration:string;
  subtitleText:string;
  captionCues?:{text:string;start:number;end:number}[];
  cues?:Cue[];
};
type Dimensions={width:number;height:number;fps:number};
type ShotEditing=Pick<EditingConfig,'captions'|'transition'|'animateStills'>;

// FFmpeg gets argument arrays, never a shell command. Keep one decoder/filter
// chain and at most two encoder threads per shot on small Docker hosts.
async function ffmpeg(args:string[],cwd:string,timeout=600000){
  try{await exec('ffmpeg',['-hide_banner','-nostdin','-v','error','-xerror','-y',...args],{cwd,timeout,maxBuffer:1024*1024})}
  catch(e){
    const failure=e as Error&{stderr?:string;signal?:string;code?:string|number};
    throw new Error('FFmpeg '+(failure.signal?'stopped with '+failure.signal:'failed ('+String(failure.code??'unknown')+')')+': '+(failure.stderr||failure.message).slice(-2000));
  }
}
const time=(seconds:number)=>{
  const cs=Math.max(0,Math.round(seconds*100));
  return Math.floor(cs/360000)+':'+String(Math.floor(cs/6000)%60).padStart(2,'0')+':'+String(Math.floor(cs/100)%60).padStart(2,'0')+'.'+String(cs%100).padStart(2,'0');
};
// Prevent user-authored narration from being interpreted as ASS override tags.
// Full-width punctuation remains readable; ordinary Hindi letters are unchanged.
const assText=(text:string)=>text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,' ').replace(/\\/g,'＼').replace(/\{/g,'｛').replace(/\}/g,'｝').replace(/\r?\n/g,'\\N');

export function shotSubtitles(shot:Shot,dimensions:Dimensions):string{
  const {width,height}=dimensions;
  const cues=shot.captionCues??[{start:0,end:shot.durationSeconds,text:shot.subtitleText||shot.narration}];
  const events=cues.flatMap(c=>{
    const start=Math.max(0,c.start),end=Math.min(shot.durationSeconds,c.end);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||!c.text.trim()||time(end)===time(start))return [];
    return ['Dialogue: 0,'+time(start)+','+time(end)+',Caption,,0,0,0,,'+assText(c.text)];
  });
  return [
    '[Script Info]','ScriptType: v4.00+','PlayResX: '+width,'PlayResY: '+height,'WrapStyle: 0','ScaledBorderAndShadow: yes','',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ['Style: Caption','Noto Sans Devanagari',Math.round(Math.min(width*.042,height*.07)),'&H00FFFFFF','&H00FFFFFF','&H550A1414','&H550A1414',-1,0,0,0,100,100,0,0,3,Math.max(2,Math.round(height*.009)),0,2,Math.round(width*.08),Math.round(width*.08),Math.round(height*.09),1].join(','),
    '', '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',...events,'',
  ].join('\n');
}

export function shotVideoFilter(shot:Shot,dims:Dimensions,editing:ShotEditing,captionFile?:string){
  const {width:w,height:h,fps}=dims,frames=shot.durationSeconds*fps,den=Math.max(1,frames-1);
  const cover=(width:number,height:number)=>'scale='+width+':'+height+':force_original_aspect_ratio=increase:force_divisible_by=2,crop='+width+':'+height+',setsar=1';
  let filter:string;
  if(shot.videoPath){
    const clip=shot.cinematicClipDuration??shot.durationSeconds;
    // The approved cinematic clip is never slowed or looped. If narration is
    // longer, hold the last frame to preserve all spoken words.
    filter='trim=duration='+clip+',setpts=PTS-STARTPTS,fps='+fps+','+cover(w,h)+',tpad=stop_mode=clone:stop_duration='+shot.durationSeconds;
  }else{
    const motion=editing.animateStills?(shot.cameraDirection??'slow-push'):'static';
    const z=motion==='slow-push'?'1+0.09*on/'+den:motion==='slow-pull'?'1.09-0.09*on/'+den:motion==='pan-left'||motion==='pan-right'?'1.12':'1';
    const x=motion==='pan-left'?'(iw-iw/zoom)*(0.15+0.7*on/'+den+')':motion==='pan-right'?'(iw-iw/zoom)*(0.85-0.7*on/'+den+')':'(iw-iw/zoom)/2';
    // Supersample the single still for smoother subpixel changes; only one
    // frame of input is used to generate this shot.
    filter=cover(w*2,h*2)+",zoompan=z='"+z+"':x='"+x+"':y='(ih-ih/zoom)/2':d="+frames+':s='+w+'x'+h+':fps='+fps;
  }
  filter+=',trim=duration='+shot.durationSeconds+',setpts=PTS-STARTPTS,setsar=1';
  if(editing.transition==='fade')filter+=',fade=t=in:st=0:d=0.18:color=0x172723';
  if(captionFile)filter+=',ass='+captionFile;
  return filter+',format=yuv420p';
}

/** Render the current narrated-shot editing contract without Chromium or the
 * native Remotion compositor. Each shot is bounded, and audio is assembled as
 * exact PCM samples so AAC encoder padding cannot accumulate across cuts. */
export async function renderNarratedStory(
  shots:Shot[],dimensions:Dimensions,publicDir:string,output:string,editing:ShotEditing,
  onShot?: (completed:number,total:number)=>Promise<void>,
):Promise<void>{
  const {width,height,fps}=dimensions;
  if(!shots.length||![width,height,fps].every(n=>Number.isInteger(n)&&n>0)||width%2||height%2||fps>60)throw new Error('Invalid narrated render dimensions or empty timeline');
  const work=await fs.mkdtemp(path.join(path.dirname(path.resolve(output)),'narrated-segments-'));
  const segments:string[]=[],track=path.join(work,'narration.pcm');
  let duration=0;
  try{
    await fs.writeFile(track,'');
    for(const [index,shot] of shots.entries()){
      const label=shot.sceneTitle??'Shot '+shot.sceneNumber;
      try{
        const seconds=shot.durationSeconds;
        if(!Number.isInteger(seconds)||seconds<=0||!shot.imagePath||!shot.audioPath)throw new Error('Invalid shot duration or missing approved image/voice');
        if(shot.videoPath&&(!Number.isFinite(shot.cinematicClipDuration??seconds)||(shot.cinematicClipDuration??seconds)<=0||(shot.cinematicClipDuration??seconds)>seconds))throw new Error('Invalid approved cinematic clip duration');
        const visuals=await resolveStorageFile(publicDir,shot.videoPath??shot.imagePath);
        const voice=await resolveStorageFile(publicDir,shot.audioPath);
        const stem='shot-'+index,segment=stem+'.mp4',pcm=stem+'.pcm';
        const captionFile=editing.captions?stem+'.ass':undefined;
        if(captionFile)await fs.writeFile(path.join(work,captionFile),shotSubtitles(shot,dimensions),'utf8');
        await ffmpeg(['-threads','1','-protocol_whitelist','file,pipe','-i',visuals,'-map','0:v:0','-an','-sn','-dn','-filter_threads','1',
          '-vf',shotVideoFilter(shot,dimensions,editing,captionFile),'-frames:v',String(seconds*fps),
          '-c:v','libx264','-threads','2','-bf','0','-preset','fast','-crf','20','-pix_fmt','yuv420p','-video_track_timescale','90000',segment],work);
        const args=['-threads','1','-protocol_whitelist','file,pipe','-i',voice];
        const normalize='aresample='+sampleRate+',aformat=sample_fmts=fltp:channel_layouts=stereo';
        const filters=['[0:a:0]'+normalize+',apad,atrim=duration='+seconds+',asetpts=PTS-STARTPTS[voice]'],tracks=['[voice]'];
        for(const [i,cue] of (shot.cues??[]).entries()){
          if(!Number.isFinite(cue.offsetSeconds)||cue.offsetSeconds<0||cue.offsetSeconds>=seconds||!Number.isFinite(cue.duration)||cue.duration<=0)throw new Error('Invalid sound cue timing');
          args.push('-threads','1','-protocol_whitelist','file,pipe','-i',await resolveStorageFile(publicDir,cue.path));
          const mark='[cue'+i+']';
          filters.push('['+(i+1)+':a:0]'+normalize+',atrim=duration='+Math.min(cue.duration,seconds-cue.offsetSeconds)+',asetpts=PTS-STARTPTS,volume=0.35,adelay='+Math.round(cue.offsetSeconds*1000)+':all=1,apad,atrim=duration='+seconds+mark);
          tracks.push(mark);
        }
        const mixed=tracks.length>1?tracks.join('')+'amix=inputs='+tracks.length+':duration=first:normalize=0,alimiter=limit=0.95:level=0:latency=1':tracks[0]+'anull';
        filters.push(mixed+',apad,atrim=duration='+seconds+'[mix]');
        await ffmpeg([...args,'-filter_complex_threads','1','-filter_complex',filters.join(';'),'-map','[mix]','-vn','-c:a','pcm_s16le','-ar',String(sampleRate),'-ac','2','-f','s16le',pcm],work);
        const pcmPath=path.join(work,pcm);
        if((await fs.stat(pcmPath)).size!==seconds*sampleRate*2*2)throw new Error('Shot audio duration does not match its timeline');
        await pipeline(createReadStream(pcmPath),createWriteStream(track,{flags:'a'}));
        await fs.rm(pcmPath);
        if(captionFile)await fs.rm(path.join(work,captionFile));
        segments.push(segment);duration+=seconds;
      }catch(e){throw new Error('Narrated render failed at '+label+': '+(e instanceof Error?e.message:String(e)))}
      await onShot?.(index+1,shots.length);
    }
    await fs.writeFile(path.join(work,'segments.txt'),segments.map((s,i)=>"file '"+s+"'\nduration "+shots[i].durationSeconds).join('\n')+'\n');
    await ffmpeg(['-f','concat','-safe','1','-i','segments.txt','-f','s16le','-ar',String(sampleRate),'-ac','2','-i','narration.pcm',
      '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','160k','-t',String(duration),'-movflags','+faststart',path.resolve(output)],work);
  }catch(e){await fs.rm(output,{force:true});throw e}
  finally{await fs.rm(work,{recursive:true,force:true})}
}
