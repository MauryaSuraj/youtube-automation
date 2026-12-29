import { IndicParlerVoiceProvider } from './indic-parler-voice-provider';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { ParlerSpeakers } from '../episode/voice-direction';

describe('Indic Parler adapter (mock HTTP)',()=>{
 const saved={...process.env};let root:string;let provider:IndicParlerVoiceProvider;
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(tmpdir(),'voice-studio-'));process.env.MEDIA_STORAGE_PATH=root;process.env.INDIC_PARLER_HTTP_URL='http://voice:5002';provider=new IndicParlerVoiceProvider()});
 afterEach(async()=>{jest.restoreAllMocks();process.env=saved;await fs.rm(root,{recursive:true,force:true})});
 it('does not advertise readiness before the local model loads',async()=>{
   jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({status:'loading',detail:'Loading model'})));
   expect(await provider.healthCheck()).toEqual({status:'unhealthy',detail:'Loading model'});
 });
 it('reports all four voices only when a compatible service is ready',async()=>{
   jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({status:'healthy',language:'hi-IN',voices:ParlerSpeakers})));
   expect((await provider.healthCheck()).status).toBe('healthy');
 });
 it('sends the approved Hindi words separately from voice emotion and pace',async()=>{
   // Supply a valid synthetic silent PCM buffer only as a transport/format fixture.
   const rate=22050, size=rate*2, wav=Buffer.alloc(44+size);
   wav.write('RIFF');wav.writeUInt32LE(36+size,4);wav.write('WAVEfmt ',8);
   wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(size,40);
   const mocked=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(new Uint8Array(wav),{headers:{'Content-Type':'audio/wav'}}));
   const result=await provider.generate({text:'कौन है?',speaker:'parler-divya',language:'hi-IN',emotion:'fear',pace:'slow'});
   expect(JSON.parse(mocked.mock.calls[0][1]!.body as string)).toEqual({text:'कौन है?',voice:'parler-divya',emotion:'fear',pace:'slow'});
   expect(result.metadata.durationSeconds).toBe(1);
 });
 it('identifies a busy model in health and rejects a second synthesis without files',async()=>{
   const mocked=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({status:'healthy',language:'hi-IN',voices:ParlerSpeakers,busy:true,elapsedSeconds:35})));
   expect((await provider.healthCheck()).detail).toContain('currently recording (35s)');
   mocked.mockResolvedValueOnce(new Response(JSON.stringify({error:'busy'}),{status:409}));
   await expect(provider.generate({text:'कौन है?',language:'hi-IN'})).rejects.toThrow('already recording');
   expect(await fs.readdir(path.join(root,'channels/shared/audio'))).toEqual([]);
 });
 it('reports the configured synthesis deadline and cleans abandoned files',async()=>{
   process.env.INDIC_PARLER_TIMEOUT_MS='1200000';
   jest.spyOn(global,'fetch').mockRejectedValueOnce(new DOMException('Timeout','TimeoutError'));
   await expect(provider.generate({text:'कौन है?',language:'hi-IN'})).rejects.toThrow('Indic Parler synthesis timed out after 1200 seconds');
   expect(await fs.readdir(path.join(root,'channels/shared/audio'))).toEqual([]);
 });
 it('rejects an unknown speaker and does not silently fall back',async()=>{
   const mocked=jest.spyOn(global,'fetch');
   await expect(provider.generate({text:'कौन है?',speaker:'default',language:'hi-IN'})).rejects.toThrow('Select a Hindi');
   expect(mocked).not.toHaveBeenCalled();
 });
});
