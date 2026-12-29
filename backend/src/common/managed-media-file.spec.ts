import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { inspectManagedFile, managedPathTokens, unlinkManagedFile } from './managed-media-file';

const id='00000000-0000-4000-8000-000000000010';
const relative='channels/shared/images/'+id+'.png';
describe('managed media deletion',()=>{
 let root:string;
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(tmpdir(),'managed-media-'));await fs.mkdir(path.join(root,'channels/shared/images'),{recursive:true})});
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true})});
 it('inspects and unlinks exactly one regular file, then treats retry as already missing',async()=>{
   const file=path.join(root,relative);await fs.writeFile(file,'abc');
   const info=await inspectManagedFile(root,relative);expect(info.byteSize).toBe(3);expect(managedPathTokens(relative)).toEqual([id]);
   await expect(unlinkManagedFile(root,info)).resolves.toEqual({removed:true,bytesFreed:3});
   await expect(fs.stat(file)).rejects.toMatchObject({code:'ENOENT'});
   await expect(unlinkManagedFile(root,info)).resolves.toEqual({removed:false,bytesFreed:0});
 });
 it('rejects traversal, arbitrary paths, absolute paths, and non-media directories',async()=>{
   for(const p of ['../outside.png','/tmp/a.mp4','channels/shared/images/../images/'+id+'.png','models/'+id+'.safetensors','channels/shared/images/','C:/a.mp4']){
     await expect(inspectManagedFile(root,p)).rejects.toThrow('recognized app-managed');
   }
 });
 it('does not unlink symlinks or hardlinked files',async()=>{
   const other=path.join(root,'other.png');await fs.writeFile(other,'keep');
   await fs.symlink(other,path.join(root,relative));
   await expect(inspectManagedFile(root,relative)).rejects.toThrow('Symbolic links');
   await fs.unlink(path.join(root,relative));await fs.link(other,path.join(root,relative));
   await expect(inspectManagedFile(root,relative)).rejects.toThrow('non-shared');
   expect(await fs.readFile(other,'utf8')).toBe('keep');
 });
 it('refuses a changed or replaced file and a missing storage volume',async()=>{
   const file=path.join(root,relative);await fs.writeFile(file,'one');
   const info=await inspectManagedFile(root,relative);await fs.writeFile(file,'different');
   await expect(unlinkManagedFile(root,info)).rejects.toThrow('changed or was replaced');
   expect(await fs.readFile(file,'utf8')).toBe('different');
   await expect(inspectManagedFile(path.join(root,'no-volume'),relative)).rejects.toMatchObject({code:'ENOENT'});
 });
});
