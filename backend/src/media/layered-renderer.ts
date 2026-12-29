import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import * as path from 'node:path';
import { LayeredPlanSchema, LayeredPlan,LayeredAudio,LayeredAudioSchema } from '../episode/layered-shot';
import { resolveStorageFile } from '../common/storage-path';
import { ImageGenerationCancelled } from './comfyui-image-provider';
import { validateSceneVideo } from './scene-video';

export async function renderLayered(planValue:LayeredPlan,root:string,preview:boolean,cancelled:()=>Promise<boolean>,audioValue?:LayeredAudio){
  const plan=LayeredPlanSchema.parse(planValue);
  const verify=async(ref:{path:string;sha256:string})=>{
    const full=await resolveStorageFile(root,ref.path);
    if((await fs.stat(full)).size>20*1024*1024||createHash('sha256').update(await fs.readFile(full)).digest('hex')!==ref.sha256)
      throw new Error('Approved 2D source changed; review the reference again.');
    return full;
  };
  const audio=audioValue?LayeredAudioSchema.parse(audioValue):undefined;
  if(!preview&&plan.layers.some(l=>l.lipSync==='amplitude')&&!audio)throw new Error('Approve the current voice recording before mouth animation.');
  const local={...plan,background:await verify(plan.background),layers:await Promise.all(plan.layers.map(async l=>({...l,file:await verify(l.reference),...(l.speakingReference?{speakingFile:await verify(l.speakingReference)}:{}),...(l.blinkingReference?{blinkingFile:await verify(l.blinkingReference)}:{})}))),...(audio?{audio:{...audio,file:await verify(audio)}}:{})};
  if(await cancelled())throw new ImageGenerationCancelled();
  const relativePath='generated/layered/'+randomUUID()+(preview?'.png':'.mp4'), destination=path.resolve(root,relativePath);
  await fs.mkdir(path.dirname(destination),{recursive:true});
  const dir=await fs.mkdtemp(path.join(path.dirname(destination),'work-'));
  try{
    const manifest=path.join(dir,'plan.json');await fs.writeFile(manifest,JSON.stringify(local));
    await new Promise<void>((resolve,reject)=>{
      const python=spawn('python3',[path.resolve(process.cwd(),'animation/render.py'),manifest,preview?'preview':'frames',destination],{stdio:['ignore','pipe','pipe']});
      const encoder=preview?undefined:spawn('ffmpeg',['-v','error','-xerror','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',plan.width+'x'+plan.height,'-framerate',String(plan.fps),'-i','pipe:0','-an','-c:v','libx264','-threads','2','-preset','fast','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart',destination],{stdio:['pipe','ignore','pipe']});
      let stderr='',failed:Error|undefined,closed=0,settled=false,checking=false;
      const stop=(error:Error)=>{failed??=error;python.kill('SIGKILL');encoder?.kill('SIGKILL');};
      const done=(code:number|null)=>{
        if(code!==0)stop(new Error('2D composition failed: '+stderr.slice(-1000)));
        if(++closed===(encoder?2:1)&&!settled){settled=true;clearInterval(poll);clearTimeout(deadline);failed?reject(failed):resolve();}
      };
      python.stderr.on('data',b=>stderr=(stderr+b.toString()).slice(-2000));python.on('error',stop);python.on('close',done);
      if(encoder){
        encoder.stderr.on('data',b=>stderr=(stderr+b.toString()).slice(-2000));encoder.on('error',stop);encoder.on('close',done);
        encoder.stdin.on('error',e=>stop(e));python.stdout.pipe(encoder.stdin);
      }else python.stdout.resume();
      const poll=setInterval(async()=>{if(checking||settled)return;checking=true;try{if(await cancelled())stop(new ImageGenerationCancelled());}catch(e){stop(e as Error)}finally{checking=false}},1000);
      const deadline=setTimeout(()=>stop(new Error('2D composition timed out')),300_000);
    });
    if(await cancelled())throw new ImageGenerationCancelled();
    const info=preview?{width:plan.width,height:plan.height}:await validateSceneVideo(destination,plan.durationSeconds);
    return {providerName:'layered-2d',providerModel:'cutout-v2',relativePath,mimeType:preview?'image/png':'video/mp4',
      metadata:{...info,sha256:createHash('sha256').update(await fs.readFile(destination)).digest('hex'),layeredPlan:plan}};
  }catch(e){await fs.rm(destination,{force:true});throw e}finally{await fs.rm(dir,{recursive:true,force:true})}
}
