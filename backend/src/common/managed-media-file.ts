import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const UUID='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FILE=new RegExp('^(?:channels/shared/(?:images|audio)/|generated/(?:videos|layered|templates)/|imports/'+UUID+'/'+UUID+'/|character-sheets/'+UUID+'/|episodes/'+UUID+'/references/)'+UUID+'\\.(?:png|jpe?g|webp|wav|mp3|mp4|webm|srt)$','i');
const RENDER=new RegExp('^projects/('+UUID+')/renders/('+UUID+')/output/(?:output\\.mp4|thumbnail\\.jpg|subtitles\\.srt)$','i');
export interface ManagedMediaFile {relativePath:string;byteSize:number;fingerprint:string}
export const mediaStorageRoot=()=>process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage');
export function storageTokens(value:unknown):string[]{
  return [...new Set((JSON.stringify(value)?.match(new RegExp(UUID,'gi'))??[]).map(s=>s.toLowerCase()))];
}
export function managedPathTokens(relativePath:string):string[]{
  const render=RENDER.exec(relativePath);
  if(render)return [render[1].toLowerCase(),render[2].toLowerCase()];
  if(!FILE.test(relativePath))throw new Error('Not a recognized app-managed media path');
  return storageTokens(relativePath.split('/').at(-1));
}

/** Destructive operations deliberately reject symlinks, hard links, arbitrary paths and directories. */
export async function inspectManagedFile(root:string,relativePath:string):Promise<ManagedMediaFile>{
  managedPathTokens(relativePath);
  const base=await fs.realpath(root); // a missing volume is not a missing file
  let current=base;
  const segments=relativePath.split('/');
  for(let i=0;i<segments.length;i++){
    current=path.join(current,segments[i]);
    let info;
    try{info=await fs.lstat(current,{bigint:true})}
    catch(error:any){if(error.code==='ENOENT')return {relativePath,byteSize:0,fingerprint:'missing'};throw error}
    if(info.isSymbolicLink())throw new Error('Symbolic links cannot be deleted by media cleanup');
    if(i<segments.length-1){if(!info.isDirectory())throw new Error('Invalid media parent directory');continue}
    if(!info.isFile()||info.nlink!==1n)throw new Error('Only an individual, non-shared regular media file can be deleted');
    if(await fs.realpath(current)!==current)throw new Error('Media path resolves to a different file');
    const byteSize=Number(info.size);
    if(!Number.isSafeInteger(byteSize))throw new Error('Unrepresentable file size');
    const fingerprint=createHash('sha256').update([info.dev,info.ino,info.size,info.mtimeNs,info.ctimeNs].join(':')).digest('hex');
    return {relativePath,byteSize,fingerprint};
  }
  throw new Error('Invalid media path');
}

export async function unlinkManagedFile(root:string,expected:ManagedMediaFile):Promise<{removed:boolean;bytesFreed:number}>{
  const current=await inspectManagedFile(root,expected.relativePath);
  if(current.fingerprint==='missing')return {removed:false,bytesFreed:0};
  if(current.fingerprint!==expected.fingerprint)throw new Error('The file changed or was replaced after selection; it was not deleted');
  // Never use recursive removal. Only the previously inspected regular file is unlinked.
  const base=await fs.realpath(root);
  try{await fs.unlink(path.join(base,...expected.relativePath.split('/')))}
  catch(error:any){if(error.code==='ENOENT')return {removed:false,bytesFreed:0};throw error}
  return {removed:true,bytesFreed:current.byteSize};
}
