import { PiperVoiceProvider } from './piper-voice-provider';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

describe('Piper HTTP adapter',()=>{
 const saved={...process.env};let root:string;let provider:PiperVoiceProvider;
 const health=(busy=false)=>new Response(JSON.stringify({language:'hi-IN',model:'hindi.onnx',voices:['default'],busy}));
 beforeEach(async()=>{
   root=await fs.mkdtemp(path.join(tmpdir(),'piper-voice-'));
   process.env.MEDIA_STORAGE_PATH=root;process.env.PIPER_HTTP_URL='http://piper:5000';provider=new PiperVoiceProvider();
 });
 afterEach(async()=>{jest.restoreAllMocks();process.env={...saved};await fs.rm(root,{recursive:true,force:true})});
 it('does not submit a second recording while health reports busy',async()=>{
   const fetch=jest.spyOn(global,'fetch').mockResolvedValueOnce(health(true));
   await expect(provider.generate({text:'कौन है?',language:'hi-IN'})).rejects.toThrow('already recording');
   expect(fetch).toHaveBeenCalledTimes(1);
 });
 it('returns a provider-specific timeout without retrying or leaving an audio file',async()=>{
   process.env.PIPER_TIMEOUT_MS='240000';
   const fetch=jest.spyOn(global,'fetch').mockResolvedValueOnce(health()).mockRejectedValueOnce(new DOMException('Timeout','TimeoutError'));
   await expect(provider.generate({text:'कौन है?',language:'hi-IN'})).rejects.toThrow('Piper synthesis timed out after 240 seconds');
   expect(fetch).toHaveBeenCalledTimes(2);
   expect(await fs.readdir(path.join(root,'channels/shared/audio'))).toEqual([]);
 });
 it('handles a concurrent request arriving after health returned idle',async()=>{
   jest.spyOn(global,'fetch').mockResolvedValueOnce(health()).mockResolvedValueOnce(new Response(null,{status:409}));
   await expect(provider.generate({text:'कौन है?',language:'hi-IN'})).rejects.toThrow('already recording');
 });
});
