import { BadRequestException } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { ImportSource, MAX_SOURCE_LENGTH, mergePackages } from './story-import-source';

export type Upload={originalname:string;buffer:Buffer};
export async function extractStoryFiles(files:Upload[],language:string):Promise<ImportSource&{ocr:boolean}>{
  if(!files.length||files.length>5||files.reduce((n,f)=>n+f.buffer.length,0)>20*1024*1024)throw new BadRequestException('Choose 1–5 documents, no more than 20 MB in total.');
  const texts:string[]=[], packages:unknown[]=[];let ocr=false;
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'episode-import-'));
  try{
    for(const [i,file] of files.entries()){
      const ext=path.extname(file.originalname).toLowerCase();
      if(!file.buffer.length||file.buffer.length>10*1024*1024)throw new BadRequestException('Each document must be nonempty and below 10 MB.');
      if(['.txt','.md','.json'].includes(ext)){
        let decoded:string;
        try{decoded=new TextDecoder('utf-8',{fatal:true}).decode(file.buffer)}catch{throw new BadRequestException('Save text documents as UTF-8.')}
        if(ext==='.json'){try{packages.push(JSON.parse(decoded))}catch{throw new BadRequestException('Invalid JSON document: '+path.basename(file.originalname))}}
        else texts.push(decoded);
      }else if(['.docx','.pdf','.png','.jpg','.jpeg'].includes(ext)){
        const filename=path.join(dir,String(i)+ext);
        await fs.writeFile(filename,file.buffer,{flag:'wx'});
        let output:{text?:string;ocr?:boolean;error?:string};
        try{
          const {stdout}=await promisify(execFile)('python3',[path.resolve(process.cwd(),'importer/extract.py'),filename,ext,/^hi(?:[-_]|$)|^hindi$/i.test(language)?'hin+eng':'eng'],{timeout:120000,maxBuffer:1_000_000});
          output=JSON.parse(stdout);
        }catch(e){
          try{output=JSON.parse(String((e as {stdout?:string}).stdout??''));}catch{output={error:'Could not extract this document. Check document tools, encoding and scan size.'}}
        }
        if(!output.text?.trim())throw new BadRequestException(path.basename(file.originalname)+': '+(output.error??'No readable text found'));
        texts.push(output.text);ocr ||= !!output.ocr;
      }else throw new BadRequestException('Unsupported file extension. Use TXT, MD, DOCX, PDF, JSON, PNG or JPG.');
    }
    const names=files.map(f=>path.basename(f.originalname).slice(0,255));
    if(packages.length){
      if(!texts.length)return {format:'package',package:mergePackages(packages),files:names,ocr:false};
      const supplemental=mergePackages(packages,false);
      if(supplemental.story||supplemental.screenplay||supplemental.shots)throw new BadRequestException('Do not mix a text manuscript with structured story, screenplay or shots. Supplemental character/location JSON bibles are supported.');
      const text=texts.join('\n\n').trim();
      if(!text||text.length>MAX_SOURCE_LENGTH)throw new BadRequestException('No readable manuscript, or the extracted text exceeds 120,000 characters.');
      return {format:'manuscript',text,package:supplemental,files:names,ocr};
    }
    const text=texts.join('\n\n').trim();
    if(!text||text.length>MAX_SOURCE_LENGTH)throw new BadRequestException('No readable manuscript, or the extracted text exceeds 120,000 characters.');
    return {format:'manuscript',text,files:names,ocr};
  }finally{await fs.rm(dir,{recursive:true,force:true})}
}
