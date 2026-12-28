import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

export class CutoutInvalidError extends Error {}
async function run(command:'validate-sprite'|'prepare-sprite',source:string,output?:string){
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
    await run('prepare-sprite',source,output);
    if((await fs.stat(output)).size>10*1024*1024)throw new CutoutInvalidError('Prepared cutout exceeds 10 MB; upload a smaller transparent PNG.');
    return await fs.readFile(output);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}
