import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

export class CutoutInvalidError extends Error {}
export class CutoutServiceUnavailableError extends Error {}
const MAX_BYTES=10*1024*1024;
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);

async function neuralCutout(source:string,output:string,baseUrl:string){
  const timeout=Number(process.env.CUTOUT_TIMEOUT_MS||600000);
  if(!Number.isSafeInteger(timeout)||timeout<1000||timeout>1800000)throw new CutoutServiceUnavailableError('Configure CUTOUT_TIMEOUT_MS between 1000 and 1800000 milliseconds.');
  if((await fs.stat(source)).size>MAX_BYTES)throw new CutoutInvalidError('Reference image exceeds 10 MB; resize it before preparing.');
  let response:Response;
  try{
    response=await fetch(baseUrl.replace(/\/$/,'')+'/segment',{
      method:'POST',headers:{'Content-Type':'application/octet-stream'},
      body:new Uint8Array(await fs.readFile(source)),signal:AbortSignal.timeout(timeout),redirect:'error'
    });
    if(response.status===422||response.status===413){
      // The private service reports a bounded set of known validation reasons.
      // Surface framing failures specifically instead of implying a download/GPU issue.
      const known=['The foreground is clipped by an image edge. Regenerate with space around the full body.','AI did not find a sufficiently isolated character.','AI could not confidently separate a subject from this background.','AI did not find a usable foreground.','The image is blank or uniform; use a visible character.','Cannot decode the reference image.','Prepared PNG exceeds 10 MB; resize the source image.','Use a PNG or JPEG between 16 and 4096 pixels.','Upload an image under 10 MB.'];
      let reason:string|undefined;
      if(response.headers.get('content-type')?.includes('application/json')&&Number(response.headers.get('content-length'))>0&&Number(response.headers.get('content-length'))<=1024){
        try{const data=await response.json() as {error?:string};if(known.includes(data.error??''))reason=data.error;}catch{/* use safe generic guidance */}
      }else await response.body?.cancel();
      throw new CutoutInvalidError(reason||'AI could not isolate a usable character from this reference. Use one full-body character with visible head, hands and feet.');
    }
    if(response.status===409){
      await response.body?.cancel();
      throw new CutoutServiceUnavailableError('Cutout model is busy. Wait for the current reference to finish before retrying.');
    }
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='image/png'||!response.body){
      await response.body?.cancel();
      throw new CutoutServiceUnavailableError('Local AI cutout service failed. Try docker compose logs --tail=100 cutout.');
    }
    if(Number(response.headers.get('content-length'))>MAX_BYTES){
      await response.body.cancel();
      throw new CutoutInvalidError('Prepared cutout exceeds 10 MB; resize the reference.');
    }
    const reader=response.body.getReader(),chunks:Buffer[]=[];
    let size=0;
    try{
      for(;;){
        const result=await reader.read();
        if(result.done)break;
        size+=result.value.byteLength;
        if(size>MAX_BYTES){await reader.cancel();throw new CutoutInvalidError('Prepared cutout exceeds 10 MB; resize the reference.');}
        chunks.push(Buffer.from(result.value));
      }
    }finally{reader.releaseLock();}
    const buffer=Buffer.concat(chunks);
    if(!buffer.subarray(0,8).equals(PNG))throw new CutoutServiceUnavailableError('Local AI cutout service returned an invalid PNG.');
    await fs.writeFile(output,buffer);
  }catch(error){
    if(error instanceof CutoutInvalidError||error instanceof CutoutServiceUnavailableError)throw error;
    throw new CutoutServiceUnavailableError('Local AI cutout service is unreachable or timed out. Check docker compose ps cutout and docker compose logs --tail=100 cutout. The first use downloads model weights.');
  }
  await run('validate-prepared',output,source);
}
async function run(command:'validate-sprite'|'prepare-sprite'|'validate-prepared',source:string,output?:string){
  try{
    await promisify(execFile)('python3',[path.resolve(process.cwd(),'animation/render.py'),command,source,...(output?[output]:[])],{timeout:25000,maxBuffer:65536});
  }catch(error){
    const e=error as {code?:number;stderr?:string};
    // Only known validation failures become a human correction; a missing
    // Python/Pillow installation, crash or timeout is not a bad character.
    if(e.code===2&&typeof e.stderr==='string'){
      const reason=e.stderr.split('\n').find(line=>line.startsWith('CUTOUT_INVALID: '));
      if(reason)throw new CutoutInvalidError(reason.slice('CUTOUT_INVALID: '.length,320));
    }
    throw error;
  }
}
export async function validateCutout(source:string){await run('validate-sprite',source);}
export async function prepareCutout(source:string):Promise<Buffer>{
  const dir=await fs.mkdtemp(path.join(tmpdir(),'episode-cutout-'));
  const output=path.join(dir,'cutout.png');
  try{
    try{
      await run('prepare-sprite',source,output);
    }catch(error){
      if(!(error instanceof CutoutInvalidError))throw error;
      const url=process.env.CUTOUT_SERVICE_URL?.trim();
      if(!url)throw error;
      await neuralCutout(source,output,url);
    }
    if((await fs.stat(output)).size>MAX_BYTES)throw new CutoutInvalidError('Prepared cutout exceeds 10 MB; upload a smaller transparent PNG.');
    return await fs.readFile(output);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}

export async function cutoutHealth():Promise<{state:string;detail:string;model?:string;busy?:boolean}>{
  const url=process.env.CUTOUT_SERVICE_URL?.trim();
  if(!url)return {state:'disabled',detail:'Plain-background cutout only; configure CUTOUT_SERVICE_URL for AI segmentation.'};
  try{
    const response=await fetch(url.replace(/\/$/,'')+'/health',{signal:AbortSignal.timeout(3000),redirect:'error'});
    if(!response.ok)throw new Error('Unavailable');
    const result=await response.json() as {status?:string;model?:string;modelLoaded?:boolean;busy?:boolean};
    if(result.status!=='ready'||!['u2net','u2netp'].includes(result.model??''))throw new Error('Invalid health');
    return {state:result.busy?'busy':result.modelLoaded?'ready':'available',model:result.model,busy:result.busy,
      detail:result.busy?'Preparing a character or downloading model weights.':result.modelLoaded?'CPU model loaded; visual quality still requires review.':'Service reachable. First AI cutout loads or downloads local weights.'};
  }catch{return {state:'unavailable',detail:'Start or inspect the cutout service: docker compose ps cutout.'};}
}
