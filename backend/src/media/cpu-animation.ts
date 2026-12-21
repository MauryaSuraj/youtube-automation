import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile,spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TemplateFrame } from './template-art';
import { TemplateShot, TemplateShotSchema } from '../common/template-story';
import { validateSceneVideo } from './scene-video';
import { ImageGenerationCancelled } from './comfyui-image-provider';
const exec=promisify(execFile);
export function cpuAnimationEnabled(){return process.env.VISUAL_VIDEO_PROVIDER?.trim()==='cpu-template';}
export async function renderCpuShot(shot:TemplateShot,cancelled:()=>Promise<boolean>=async()=>false){
  TemplateShotSchema.parse(shot);
  if(await cancelled())throw new ImageGenerationCancelled();
  const relativePath='generated/templates/'+randomUUID()+'.mp4';
  const destination=path.resolve(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),relativePath);
  await fs.mkdir(path.dirname(destination),{recursive:true});
  const dir=await fs.mkdtemp(path.join(path.dirname(destination),'frames-'));
  const frameCount=shot.durationSeconds*24;
  try{
    // Use native FFmpeg SVG decoder if installed; otherwise rsvg-convert (bundled in Docker).
    const decoders=await exec('ffmpeg',['-hide_banner','-decoders'],{timeout:10000});
    const svgDecoder=/\blibrsvg\s/.test(decoders.stdout);
    for(let frame=0;frame<frameCount;frame++){
      if(frame%8===0&&await cancelled())throw new ImageGenerationCancelled();
      const name=path.join(dir,'frame-'+String(frame).padStart(4,'0'));
      await fs.writeFile(name+'.svg',renderToStaticMarkup(createElement(TemplateFrame,{...shot,frame,durationInFrames:frameCount})));
      if(!svgDecoder)await exec('rsvg-convert',['-o',name+'.png',name+'.svg'],{timeout:15000});
    }
    await new Promise<void>((resolve,reject)=>{
      const child=spawn('ffmpeg',['-v','error','-xerror','-y','-threads','1','-framerate','24',...(svgDecoder?['-c:v','librsvg']:[]),'-i',
        path.join(dir,'frame-%04d.'+(svgDecoder?'svg':'png')),'-frames:v',String(frameCount),'-an','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-movflags','+faststart',destination],{stdio:['ignore','ignore','pipe']});
      let stderr='',stopped:unknown;let checking=false;
      child.stderr.on('data',(chunk:Buffer)=>stderr=(stderr+chunk.toString()).slice(-1200));
      const poll=setInterval(async()=>{if(checking)return;checking=true;try{if(await cancelled()){stopped=new ImageGenerationCancelled();child.kill('SIGKILL');}}catch(error){stopped=error;child.kill('SIGKILL');}finally{checking=false;}},1000);
      const deadline=setTimeout(()=>{stopped=new Error('CPU animation encoding timed out');child.kill('SIGKILL');},120000);
      child.on('error',error=>{clearInterval(poll);clearTimeout(deadline);reject(error);});
      child.on('close',code=>{clearInterval(poll);clearTimeout(deadline);if(stopped)reject(stopped);else if(code===0)resolve();else reject(new Error('CPU animation encoding failed: '+stderr));});
    });
    if(await cancelled())throw new ImageGenerationCancelled();
    const info=await validateSceneVideo(destination,shot.durationSeconds);
    return {relativePath,metadata:{...info,sha256:createHash('sha256').update(await fs.readFile(destination)).digest('hex'),templateVersion:'rabbit-fox-v1',shot}};
  }catch(error){await fs.rm(destination,{force:true});throw error;}
  finally{await fs.rm(dir,{recursive:true,force:true});}
}
