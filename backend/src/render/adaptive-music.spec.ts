import { ambientBed,musicBlocks,resolveMusicMood,SCORE_MOODS,SCORE_VERSION } from './adaptive-music';
import { EditingConfigSchema,EditingSnapshotSchema,freezeEditing,mixEditingAudio,previewMood } from './editing';
import { episodeShot } from '../episode/episode-shot';
import { execFileSync,spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

describe('scene-aware music',()=>{
  it('selects distinct moods from approved English/Hindi story beats, respecting creator overrides',()=>{
    expect(resolveMusicMood({emotion:'mysterious',narration:'वह डर गया।'})).toBe('mystery');
    expect(resolveMusicMood({emotion:'fear'})).toBe('fear');
    expect(resolveMusicMood({emotion:'tense'})).toBe('suspense');
    expect(resolveMusicMood({action:'He tries to escape'})).toBe('chase');
    expect(resolveMusicMood({narration:'वह बहुत उदास था।'})).toBe('sadness');
    expect(resolveMusicMood({narration:'एक नई उम्मीद दिखाई दी।'})).toBe('hope');
    expect(resolveMusicMood({musicMood:'silence',emotion:'fear'})).toBe('silence');
    expect(resolveMusicMood({musicMood:'calm',emotion:'fear'})).toBe('calm');
    expect(resolveMusicMood({})).toBe('calm');
  });
  it('groups adjacent matching moods using actual durations, including silence',()=>{
    expect(musicBlocks([{durationSeconds:4,musicMood:'mystery'},{durationSeconds:6,musicMood:'mystery'},{durationSeconds:2,musicMood:'silence'},{durationSeconds:3,musicMood:'fear'}])).toEqual([
      {mood:'mystery',durationSeconds:10,startSeconds:0},{mood:'silence',durationSeconds:2,startSeconds:10},{mood:'fear',durationSeconds:3,startSeconds:12},
    ]);
    expect(()=>musicBlocks([{durationSeconds:NaN}])).toThrow('Invalid');
  });
  it('makes original, distinct, repeatable beds with valid PCM headers',()=>{
    const hashes=SCORE_MOODS.map(mood=>{
      const b=ambientBed(mood);expect(b.toString('ascii',0,4)).toBe('RIFF');expect(b.readUInt32LE(24)).toBe(24000);
      expect(b.readUInt32LE(40)).toBe(12*24000*2);
      return createHash('sha256').update(b).digest('hex');
    });
    expect(new Set(hashes).size).toBe(SCORE_MOODS.length);
    expect(createHash('sha256').update(ambientBed(SCORE_MOODS[0])).digest('hex')).toBe(hashes[0]);
  });
  it('retains a storyboard mood in the handoff shot contract',()=>{
    const metadata={id:'SHOT1',plotSceneId:'SC1',engine:'still-motion',environmentId:'ENV1',reference:{path:'x',sha256:'a',approved:true,mimeType:'image/png'},characterVersionIds:[],musicMood:'silence'};
    expect(episodeShot({episode:{},scenes:[{id:'scene',episodeShot:metadata}]},'scene')?.musicMood).toBe('silence');
  });
  it('requires licensing for mapped music and freezes a versioned, exact library snapshot',async()=>{
    expect(EditingConfigSchema.safeParse({musicMode:'adaptive',moodTracks:{fear:'score.wav'}}).success).toBe(false);
    expect(EditingConfigSchema.safeParse({musicMode:'adaptive',moodTracks:{fear:'../score.wav'},licensed:true}).success).toBe(false);
    expect(EditingConfigSchema.safeParse({musicMode:'adaptive',moodTracks:{invalid:'score.wav'},licensed:true}).success).toBe(false);
    expect(EditingConfigSchema.safeParse({musicMode:'adaptive',music:'score.wav',licensed:true}).success).toBe(false);
    const snapshot=await freezeEditing({musicMode:'adaptive'});
    expect(snapshot.adaptiveVersion).toBe(SCORE_VERSION);
    expect(EditingSnapshotSchema.safeParse({...snapshot,adaptiveVersion:undefined}).success).toBe(false);
    const config=EditingConfigSchema.parse({});
    expect(config.musicMode).toBe('fixed');
    expect(EditingSnapshotSchema.safeParse({config:{music:null,cue:null},musicSha256:null,cueSha256:null}).success).toBe(true);
  });

  const mediaTest=spawnSync('ffmpeg',['-version']).status===0?it:it.skip;
  mediaTest('mixes adaptive music with actual speech ducking, deliberate silence, and unchanged video duration',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'creator-adaptive-test-')),prior=process.env.EDITING_AUDIO_PATH;
    process.env.EDITING_AUDIO_PATH=root;
    try{
      const input=path.join(root,'input.mp4'),out=path.join(root,'out.mp4');
      // 10 seconds with a deterministic strong voice proxy from 2–5 seconds.
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x96:rate=24:duration=10','-f','lavfi','-i',"aevalsrc=if(between(t\\,2\\,5)\\,0.65*sin(2*PI*1000*t)\\,0):s=48000:d=10",'-c:v','libx264','-threads','1','-c:a','aac','-t','10',input]);
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','aevalsrc=0.6*sin(2*PI*220*t):s=48000:d=2',path.join(root,'track.wav')]);
      const snapshot=await freezeEditing({musicMode:'adaptive',moodTracks:{mystery:'track.wav'},licensed:true,musicVolume:.3});
      expect(snapshot.moodSha256.mystery).toMatch(/^[a-f0-9]{64}$/);
      const scenes=[{durationSeconds:3,musicMood:'mystery' as const},{durationSeconds:4,musicMood:'mystery' as const},{durationSeconds:3,musicMood:'silence' as const}];
      await mixEditingAudio(input,out,scenes,true,snapshot);
      const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',out],{encoding:'utf8'}));
      expect(probe.streams.map((s:{codec_type:string})=>s.codec_type)).toEqual(['video','audio']);
      expect(Number(probe.format.duration)).toBeCloseTo(10,1);
      const pcm=execFileSync('ffmpeg',['-v','error','-i',out,'-map','0:a:0','-ac','1','-ar','48000','-f','s16le','-'],{maxBuffer:2000000});
      // Measure projection onto the known music frequency independently of the voice.
      const magnitude=(f:number,from:number,to:number)=>{
        let real=0,imag=0,n=0;
        for(let i=from*48000;i<to*48000;i++){const v=pcm.readInt16LE(i*2)/32768,a=2*Math.PI*i*f/48000;real+=v*Math.cos(a);imag+=v*Math.sin(a);n++;}
        return 2*Math.hypot(real,imag)/n;
      };
      const quietBed=magnitude(220,1,1.5),duckedBed=magnitude(220,3,4),recoveredBed=magnitude(220,6,6.5);
      expect(quietBed).toBeGreaterThan(.08);
      expect(duckedBed).toBeLessThan(quietBed*.6);
      expect(recoveredBed).toBeGreaterThan(duckedBed*1.5);
      expect(magnitude(1000,3,4)).toBeGreaterThan(.3);
      expect(magnitude(220,8,9)).toBeLessThan(.005);
      // An approved replacement cannot silently change the final score.
      await fs.appendFile(path.join(root,'track.wav'),'changed');
      await expect(mixEditingAudio(input,path.join(root,'changed.mp4'),scenes,true,snapshot)).rejects.toThrow('changed');
      expect((await fs.readdir(root)).filter(f=>f.startsWith('score-'))).toEqual([]);
    }finally{if(prior===undefined)delete process.env.EDITING_AUDIO_PATH;else process.env.EDITING_AUDIO_PATH=prior;await fs.rm(root,{recursive:true,force:true});}
  },30000);
  mediaTest('can preview and render built-in music offline without providing a library file',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'creator-local-score-test-'));
    try{
      const sample=await previewMood('fear',{musicMode:'adaptive'});
      expect(sample.toString('ascii',0,4)).toBe('RIFF');
      const input=path.join(root,'visual.mp4'),out=path.join(root,'out.mp4');
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x96:rate=24:duration=3','-c:v','libx264','-threads','1',input]);
      const snapshot=await freezeEditing({musicMode:'adaptive'});
      await mixEditingAudio(input,out,[{durationSeconds:1,musicMood:'calm'},{durationSeconds:2,musicMood:'fear'}],false,snapshot);
      const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type','-of','json',out],{encoding:'utf8'}));
      expect(probe.streams.map((s:{codec_type:string})=>s.codec_type)).toEqual(['video','audio']);
      expect(Number(probe.format.duration)).toBeCloseTo(3,1);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  },30000);
});
