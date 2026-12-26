import { assignSpeech } from './speech';
import { reusedAssetMetadata } from './asset-reuse';
import { ComfyUiImageProvider } from '../media/comfyui-image-provider';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

describe('pre-test cinematic quality safeguards',()=>{
  it('keeps the exact approved narrator and character speech through shot boundaries',()=>{
    const parts=[{speaker:'narrator',text:'अमन अकेला था।'},{speaker:'CHAR01',text:'यह ट्रेन कहाँ से आई?',voiceModel:'hi_IN-pratham-medium' as const}];
    expect(assignSpeech(parts,['अमन अकेला था। यह ट्रेन','कहाँ से आई?'])).toEqual([
      [{speaker:'narrator',text:'अमन अकेला था।'},{speaker:'CHAR01',text:'यह ट्रेन',voiceModel:'hi_IN-pratham-medium'}],
      [{speaker:'CHAR01',text:'कहाँ से आई?',voiceModel:'hi_IN-pratham-medium'}],
    ]);
    expect(()=>assignSpeech(parts,['अमन अकेला था।','यह कार कहाँ से आई?'])).toThrow();
  });
  it('preserves only assets with identical scene revision and approved review',()=>{
    const metadata={scriptVersion:1,sceneRevision:'old',review:{status:'APPROVED'},sha256:'abc'};
    expect(reusedAssetMetadata(metadata,1,2,'old','old')).toEqual({...metadata,scriptVersion:2,reusedFromScriptVersion:1});
    expect(reusedAssetMetadata(metadata,1,2,'old','new')).toBeUndefined();
    expect(reusedAssetMetadata({...metadata,review:{status:'PENDING'}},1,2,'old','old')).toBeUndefined();
  });
  it.each(['episode-reference-img2img.json','episode-reference-ipadapter.json'])('uses a connected image in %s',async name=>{
    const raw=JSON.parse(await fs.readFile(path.resolve(process.cwd(),'../comfyui-workflows',name),'utf8'));
    const provider=new ComfyUiImageProvider({} as any);
    const result=provider['prepareWorkflow'](raw,{prompt:'test',referenceFilename:'approved.png',width:432,height:768,requireReference:true});
    expect(result.settings.referenceConditioning).toBe(true);
    expect((result.workflow['10'] as any).inputs.image).toBe('approved.png');
  });
  it('rejects a disconnected LoadImage pretending to provide identity conditioning',async()=>{
    const raw=JSON.parse(await fs.readFile(path.resolve(process.cwd(),'../comfyui-workflows/episode-reference-ipadapter.json'),'utf8'));
    raw['3'].inputs.model=['4',0];
    const provider=new ComfyUiImageProvider({} as any);
    expect(()=>provider['prepareWorkflow'](raw,{prompt:'test',referenceFilename:'approved.png'})).toThrow('disconnected');
  });
});

import { generateEpisodeVoice } from '../media/episode-voice';
import { writeSilentShot } from '../media/silent-shot';
import { tmpdir } from 'node:os';
describe('speech assembly',()=>{
  it('combines separately synthesized speaker WAVs with the expected duration',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'episode-voice-test-'));
    const generate=jest.fn(async (request:any)=>({...await writeSilentShot(1,root),providerModel:request.speaker}));
    try{
      const result=await generateEpisodeVoice({name:'piper',generate,healthCheck:async()=>({status:'healthy'})},[
        {speaker:'narrator',text:'नमस्ते',voiceModel:'default'},
        {speaker:'CHAR01',text:'कौन है?',voiceModel:'hi_IN-pratham-medium'}
      ],'hi-IN',root);
      expect(generate.mock.calls.map(call=>call[0].speaker)).toEqual(['default','hi_IN-pratham-medium']);
      expect(result.metadata.durationSeconds).toBeCloseTo(2,1);
      expect(await fs.stat(path.join(root,result.relativePath))).toBeDefined();
    }finally{await fs.rm(root,{recursive:true,force:true})}
  },15000);
});
