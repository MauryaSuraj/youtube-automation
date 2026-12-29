import {captionCues,EditingConfigSchema,freezeEditing,mixEditingAudio} from './editing';
import {execFileSync,spawnSync} from 'node:child_process';
import {promises as fs} from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
describe('editing preferences and real audio mixing',()=>{
 it('validates track names, authorization and volume',()=>{
   expect(EditingConfigSchema.safeParse({music:'../music.mp3',licensed:true}).success).toBe(false);
   expect(EditingConfigSchema.safeParse({music:'song.wav'}).success).toBe(false);
   expect(EditingConfigSchema.safeParse({music:'song.wav',licensed:true,musicVolume:.8}).success).toBe(false);
   expect(EditingConfigSchema.safeParse({music:'song.wav',licensed:true}).success).toBe(true);
 });
 it('uses consecutive, non-overlapping caption cues across actual voice duration',()=>{
   const cues=captionCues('एक दो तीन चार पांच छह सात आठ नौ दस',4);
   expect(cues).toEqual([{text:'एक दो तीन चार पांच छह',start:0,end:2.4},{text:'सात आठ नौ दस',start:2.4,end:4}]);
 });
 it('prefers Hindi sentence boundaries and preserves every approved word',()=>{
   const text='अरविंद अकेला था। तभी ट्रेन आई। वह डर गया।';
   const cues=captionCues(text,5);
   expect(cues.map(x=>x.text)).toEqual(['अरविंद अकेला था। तभी ट्रेन आई।','वह डर गया।']);
   expect(cues.map(x=>x.text).join(' ')).toBe(text);
   expect(cues.at(-1)?.end).toBe(5);
 });
 const mediaTest=spawnSync('ffmpeg',['-version']).status===0?it:it.skip;
 mediaTest('mixes a real music track and cut cue without changing video duration, and refuses changed tracks',async()=>{
   const root=await fs.mkdtemp(path.join(os.tmpdir(),'creator-mix-'));const prior=process.env.EDITING_AUDIO_PATH;process.env.EDITING_AUDIO_PATH=root;
   try{
    execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x192:rate=24:duration=4','-c:v','libx264','-threads','1',path.join(root,'clip.mp4')]);
    for(const name of ['music.wav','cue.wav'])execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=1',path.join(root,name)]);
    const snapshot=await freezeEditing({music:'music.wav',cue:'cue.wav',licensed:true});
    await mixEditingAudio(path.join(root,'clip.mp4'),path.join(root,'mixed.mp4'),[{durationSeconds:2},{durationSeconds:2}],false,snapshot);
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',path.join(root,'mixed.mp4')],{encoding:'utf8'}));
    expect(probe.streams.map((s:any)=>s.codec_type)).toEqual(['video','audio']);expect(Number(probe.format.duration)).toBeCloseTo(4,1);
    await fs.appendFile(path.join(root,'music.wav'),'tampered');
    await expect(mixEditingAudio(path.join(root,'clip.mp4'),path.join(root,'bad.mp4'),[{durationSeconds:4}],false,snapshot)).rejects.toThrow('changed');
   }finally{if(prior===undefined)delete process.env.EDITING_AUDIO_PATH;else process.env.EDITING_AUDIO_PATH=prior;await fs.rm(root,{recursive:true,force:true});}
 },30000);
});
