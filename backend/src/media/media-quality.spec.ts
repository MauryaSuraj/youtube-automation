import { audioStats,frameStats,frameDifference,wordErrorRate,MediaQualityService } from './media-quality.service';
import { execFileSync,spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
describe('decoded media quality',()=>{
  it('measures silence, clipping, blank frames and temporal differences',()=>{
    expect(audioStats(Buffer.alloc(32000)).activeRatio).toBe(0);
    const clipping=Buffer.alloc(32000);for(let i=0;i<clipping.length;i+=2)clipping.writeInt16LE(32767,i);
    expect(audioStats(clipping).clippedRatio).toBe(1);
    expect(frameStats(Buffer.alloc(4096)).deviation).toBe(0);
    expect(frameDifference(Buffer.alloc(4096),Buffer.alloc(4096,100))).toBe(100);
  });
  it('compares Hindi transcripts without confusing punctuation for pronunciation errors',()=>{
    expect(wordErrorRate('कृष्ण और सुदामा।','कृष्ण और सुदामा')).toBe(0);
    expect(wordErrorRate('कृष्ण और सुदामा','कृष्ण और राम')).toBeCloseTo(1/3);
    expect(wordErrorRate('कृष्ण और सुदामा','')).toBe(1);
  });
  const mediaTest=spawnSync('ffmpeg',['-version']).status===0?it:it.skip;
  mediaTest('decodes real MP4 and WAV files and fails closed without reviewers',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'media-quality-'));
    const before=process.env;process.env={...before,MEDIA_STORAGE_PATH:root};delete process.env.OLLAMA_VISION_REVIEW_MODEL;delete process.env.SPEECH_REVIEW_URL;
    try{
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x192:rate=24:duration=3','-c:v','libx264','-threads','1',path.join(root,'motion.mp4')]);
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x192:rate=1:duration=1','-vf','tpad=stop_mode=clone:stop_duration=2,fps=24','-c:v','libx264','-threads','1',path.join(root,'still.mp4')]);
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=black:size=128x192:rate=24:duration=3','-c:v','libx264','-threads','1',path.join(root,'blank.mp4')]);
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=1',path.join(root,'tone.wav')]);
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','1',path.join(root,'silence.wav')]);
      const quality=new MediaQualityService({} as any);
      await expect(quality.visual('motion.mp4','animated test pattern',3)).resolves.toMatchObject({decision:'REVIEW_REQUIRED',sha256:expect.stringMatching(/^[0-9a-f]{64}$/)});
      await expect(quality.visual('blank.mp4','animated test pattern',3)).rejects.toThrow('blank');
      await expect(quality.visual('still.mp4','room',3)).rejects.toThrow('frozen');
      await expect(quality.visual('still.mp4','room',3,[],undefined,true)).resolves.toMatchObject({technical:{intentionalStill:true}});
      await expect(quality.audio('tone.wav','नमस्ते','hi-IN','piper')).resolves.toMatchObject({decision:'REVIEW_REQUIRED'});
      await expect(quality.audio('silence.wav','नमस्ते','hi-IN','piper')).rejects.toThrow('silent');
    }finally{process.env=before;await fs.rm(root,{recursive:true,force:true});}
  },30000);
});
