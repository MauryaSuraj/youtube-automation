import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { renderNarratedStory, shotSubtitles, shotVideoFilter } from './narrated-renderer';

const exec=promisify(execFile);
const shot={sceneNumber:1,sceneTitle:'SC001 · SH01',durationSeconds:2,imagePath:'image.png',audioPath:'voice.wav',
  narration:'अरविंद स्टेशन पर अकेला था।',subtitleText:'अरविंद स्टेशन पर अकेला था।',captionCues:[{text:'अरविंद स्टेशन पर अकेला था।',start:0,end:1.25}]};
const config={captions:true,transition:'fade' as const,animateStills:true};
const dims={width:320,height:180,fps:30};

describe('bounded narrated FFmpeg renderer',()=>{
  it('preserves Hindi caption text and timing, and prevents ASS override injection',()=>{
    const content=shotSubtitles({...shot,captionCues:[{text:'अरविंद {\\pos(0,0)} आया।',start:.25,end:5}]},dims);
    expect(content).toContain('Dialogue: 0,0:00:00.25,0:00:02.00');
    expect(content).toContain('अरविंद ｛＼pos(0,0)｝ आया।');
    expect(content).not.toContain('{\\pos');
    expect(content).toContain('Noto Sans Devanagari');
    expect(shotSubtitles(shot,dims)).toContain('0:00:01.25');
  });
  it('uses a bounded still-motion filter and freezes a real cinematic clip when narration extends it',()=>{
    expect(shotVideoFilter({...shot,cameraDirection:'pan-left'},dims,config,'shot-0.ass')).toContain('zoompan');
    expect(shotVideoFilter(shot,dims,{...config,animateStills:false})).toContain("z='1'");
    const clip=shotVideoFilter({...shot,videoPath:'clip.mp4',cinematicClipDuration:1},dims,config);
    expect(clip).toContain('trim=duration=1');
    expect(clip).toContain('tpad=stop_mode=clone');
    expect(clip).not.toContain('zoompan');
    expect(shotVideoFilter(shot,dims,{...config,transition:'cut'})).not.toContain('fade=');
  });
  const integration=process.env.TEST_FFMPEG==='1'?it:it.skip;
  integration('renders real stills, Hindi captions, motion, a cinematic clip and timed cues with exact length/fps/audio',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'narrated-render-test-'));
    const run=async(args:string[])=>exec('ffmpeg',['-v','error','-y',...args],{cwd:root,timeout:30000,maxBuffer:1024*1024});
    try{
      await run(['-f','lavfi','-i','testsrc2=s=320x180:r=30','-frames:v','1','-threads','1','image.png']);
      await run(['-f','lavfi','-i','sine=frequency=440:duration=1.25','-c:a','pcm_s16le','voice.wav']);
      await run(['-f','lavfi','-i','sine=frequency=880:duration=0.3','-c:a','pcm_s16le','cue.wav']);
      await run(['-f','lavfi','-i','testsrc2=s=320x180:r=24:d=1','-f','lavfi','-i','sine=frequency=200:duration=1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','aac','clip.mp4']);
      const steps=jest.fn().mockResolvedValue(undefined);
      const output=path.join(root,'output.mp4');
      const hd={width:1280,height:720,fps:30};
      await renderNarratedStory([
        {...shot,cameraDirection:'slow-push',cues:[{path:'cue.wav',offsetSeconds:1,duration:.3}]},
        {...shot,sceneNumber:2,videoPath:'clip.mp4',cinematicClipDuration:1},
        {...shot,sceneNumber:3,durationSeconds:2,cameraDirection:'pan-right'},
      ],hd,root,output,config,steps);
      const {stdout}=await exec('ffprobe',['-v','error','-count_frames','-show_entries','format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames','-of','json',output]);
      const probe=JSON.parse(stdout);
      expect(Number(probe.format.duration)).toBeCloseTo(6,2);
      expect(probe.streams).toEqual(expect.arrayContaining([
        expect.objectContaining({codec_type:'video',codec_name:'h264',width:1280,height:720,r_frame_rate:'30/1',nb_read_frames:'180'}),
        expect.objectContaining({codec_type:'audio',codec_name:'aac'}),
      ]));
      expect(steps.mock.calls).toEqual([[1,3],[2,3],[3,3]]);
      await run(['-xerror','-threads','1','-i',output,'-f','null','-']);
      expect((await fs.readdir(root)).some(n=>n.startsWith('narrated-segments-'))).toBe(false);
      // Failed attempts identify the shot and leave no final output or temporary segments.
      const bad=path.join(root,'bad.mp4');
      await expect(renderNarratedStory([{...shot,sceneTitle:'Broken shot',audioPath:'missing.wav'}],dims,root,bad,config)).rejects.toThrow('Broken shot');
      await expect(fs.stat(bad)).rejects.toMatchObject({code:'ENOENT'});
      expect((await fs.readdir(root)).some(n=>n.startsWith('narrated-segments-'))).toBe(false);
    }finally{await fs.rm(root,{recursive:true,force:true})}
  },90000);
  integration('joins 52 independently encoded shots without accumulating audio padding or frames',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'narrated-many-shots-'));
    try{
      await exec('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=160x90','-frames:v','1','-threads','1',path.join(root,'image.png')]);
      await exec('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=0.5','-c:a','pcm_s16le',path.join(root,'voice.wav')]);
      const output=path.join(root,'output.mp4');
      const count=52;
      await renderNarratedStory(Array.from({length:count},(_,i)=>({...shot,sceneNumber:i+1,durationSeconds:1})),{width:160,height:90,fps:30},root,output,{...config,captions:false,animateStills:false,transition:'cut'});
      const {stdout}=await exec('ffprobe',['-v','error','-count_frames','-show_entries','format=duration:stream=codec_type,nb_read_frames,r_frame_rate','-of','json',output]);
      const probe=JSON.parse(stdout);
      expect(Number(probe.format.duration)).toBeCloseTo(count,2);
      expect(probe.streams.find((s:any)=>s.codec_type==='video').nb_read_frames).toBe(String(count*30));
      expect(probe.streams.find((s:any)=>s.codec_type==='video').r_frame_rate).toBe('30/1');
    }finally{await fs.rm(root,{recursive:true,force:true})}
  },180000);
});
