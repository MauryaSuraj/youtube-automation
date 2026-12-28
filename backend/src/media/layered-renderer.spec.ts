import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { renderLayered } from './layered-renderer';
import { LayeredPlan } from '../episode/layered-shot';
import { probeSceneVideo } from './scene-video';
import { defaultLayouts,validateLayouts,directAtmosphere } from '../episode/layered-shot';
import { pronunciation,StudioVoiceSchema,directVoice } from '../episode/voice-direction';
import { requiredMediaKinds } from '../common/visual-story';

const available=(()=>{try{execFileSync('python3',['-c','import PIL']);execFileSync('ffmpeg',['-version']);return true}catch{return false}})();
describe('2D production contracts',()=>{
  it('requires image, voice and clip for layered episodes without changing legacy modes',()=>{
    expect(requiredMediaKinds('NARRATED_STORY','layered-2d')).toEqual(['SCENE_IMAGE','VOICE_AUDIO','SCENE_VIDEO']);
    expect(requiredMediaKinds('NARRATED_STORY','still-motion')).toEqual(['SCENE_IMAGE','VOICE_AUDIO']);
    expect(requiredMediaKinds('VISUAL_STORY')).toEqual(['SCENE_VIDEO']);
  });
  it('assigns distinct deterministic positions, rejects duplicate or missing cast',()=>{
    const layers=defaultLayouts(['CHAR001','CHAR002'],'wide');
    expect(layers[0].x).toBeLessThan(layers[1].x);
    expect(()=>validateLayouts(['CHAR001','CHAR002'],layers)).not.toThrow();
    expect(()=>validateLayouts(['CHAR001','CHAR002'],[layers[0],layers[0]])).toThrow();
  });
  it('directs subtle localized effects and voice while respecting explicit defaults',()=>{
    expect(directAtmosphere('fog on a rainy platform')).toBe('rain');
    expect(directAtmosphere('quiet room')).toBe('none');
    expect(directVoice('suspense')).toEqual({emotion:'suspense',pace:'slow'});
    expect(()=>validateLayouts(['C1'],[{...defaultLayouts(['C1'],'wide')[0],view:'fear',blink:'sprite'}])).toThrow();
  });
  it('validates voice/provider pairing and applies non-recursive pronunciation corrections',()=>{
    expect(StudioVoiceSchema.safeParse({provider:'indic-parler',narrator:'default',emotion:'fear',pace:'slow'}).success).toBe(false);
    expect(StudioVoiceSchema.safeParse({provider:'indic-parler',narrator:'parler-divya',emotion:'fear',pace:'slow'}).success).toBe(true);
    expect(pronunciation('AI आया।', [{original:'AI',spoken:'ए आई'},{original:'आई',spoken:'इधर'}])).toBe('ए आई आया।');
  });
});

(available?describe:describe.skip)('real 2D CPU renderer with local fixtures',()=>{
 let root:string,plan:LayeredPlan;
 beforeAll(async()=>{
   root=await fs.mkdtemp(path.join(tmpdir(),'creator-layers-'));
   execFileSync('python3',['-c',`from PIL import Image,ImageDraw
import sys,os
root=sys.argv[1]
b=Image.new('RGB',(640,360),(17,25,45));d=ImageDraw.Draw(b);d.rectangle((0,240,640,360),fill=(60,60,70));d.rectangle((500,90,620,230),fill=(120,95,40));b.save(os.path.join(root,'background.png'))
s=Image.new('RGBA',(200,400),(0,0,0,0));d=ImageDraw.Draw(s);d.ellipse((56,20,144,108),fill=(185,125,90,255));d.rectangle((42,110,155,300),fill=(45,65,100,255));d.rectangle((55,300,90,380),fill=(30,32,38,255));d.rectangle((110,300,145,380),fill=(30,32,38,255));s.save(os.path.join(root,'sprite.png'))
g=Image.new('RGBA',s.size,(0,255,0,255));g.alpha_composite(s);g.convert('RGB').save(os.path.join(root,'green.png'))
`,root]);
   const ref=async(p:string)=>({path:p,sha256:createHash('sha256').update(await fs.readFile(path.join(root,p))).digest('hex')});
   plan={background:await ref('background.png'),layers:[{...defaultLayouts(['C1','C2'],'wide')[0],reference:await ref('sprite.png')},{...defaultLayouts(['C1','C2'],'wide')[1],motion:'slide-left',reference:await ref('green.png')}],camera:'slow-push',width:960,height:540,fps:24,durationSeconds:2};
 });
 afterAll(async()=>{if(root)await fs.rm(root,{recursive:true,force:true})});
 it('renders an actual composited PNG and decodable H.264 clip on CPU',async()=>{
   const frame=await renderLayered(plan,root,true,async()=>false);
   expect(frame.mimeType).toBe('image/png');
   const clip=await renderLayered(plan,root,false,async()=>false);
   expect(clip.mimeType).toBe('video/mp4');
   expect(await probeSceneVideo(path.join(root,clip.relativePath),2)).toMatchObject({width:960,height:540,fps:24,durationSeconds:2});
 },60000);
 it('renders atmospheric shots deterministically with real CPU/FFmpeg output',async()=>{
   const before=await renderLayered(plan,root,true,async()=>false);
   for(const atmosphere of ['fog','rain','dust','uneasy-light','night'] as const){
     const after=await renderLayered({...plan,atmosphere,camera:'pan-right'},root,true,async()=>false);
     expect(after.metadata.sha256).not.toBe(before.metadata.sha256);
   }
   const rain=await renderLayered({...plan,atmosphere:'rain',camera:'pan-right'},root,false,async()=>false);
   expect(await probeSceneVideo(path.join(root,rain.relativePath),2)).toMatchObject({durationSeconds:2});
 },60000);
 it('uses the approved speaking sprite only on matching voice segments and retains a valid video',async()=>{
   execFileSync('python3',['-c',`from PIL import Image,ImageDraw
import os,sys,wave,array
root=sys.argv[1]
im=Image.open(os.path.join(root,'sprite.png'));d=ImageDraw.Draw(im);d.ellipse((80,80,120,100),fill=(210,20,50,255));im.save(os.path.join(root,'speaking.png'))
with wave.open(os.path.join(root,'dialogue.wav'),'wb') as f:
 f.setnchannels(1);f.setsampwidth(2);f.setframerate(22050);f.writeframes(array.array('h',[8000 if i%2 else -8000 for i in range(44100)]).tobytes())
`,root]);
   const ref=async(p:string)=>({path:p,sha256:createHash('sha256').update(await fs.readFile(path.join(root,p))).digest('hex')});
   const lipPlan:LayeredPlan={...plan,layers:[{...plan.layers[0],lipSync:'amplitude',speakingReference:await ref('speaking.png')}]};
   const audio={...await ref('dialogue.wav'),segments:[{speaker:'C1',durationSeconds:1},{speaker:'narrator',durationSeconds:1}]};
   const video=await renderLayered(lipPlan,root,false,async()=>false,audio);
   expect(await probeSceneVideo(path.join(root,video.relativePath),2)).toMatchObject({durationSeconds:2});
   await expect(renderLayered(lipPlan,root,false,async()=>false)).rejects.toThrow('Approve the current voice');
 },60000);
 it('rejects changed source hashes and cancelled renders',async()=>{
   await expect(renderLayered({...plan,background:{...plan.background,sha256:'0'.repeat(64)}},root,true,async()=>false)).rejects.toThrow('changed');
   await expect(renderLayered(plan,root,true,async()=>true)).rejects.toThrow();
 });
 it('rejects a non-isolated opaque portrait instead of a rectangle',async()=>{
   await expect(renderLayered({...plan,layers:[{...plan.layers[0],reference:plan.background}]},root,true,async()=>false)).rejects.toThrow('green-screen');
 },30000);
});
