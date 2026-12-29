import { ComfyUiImageProvider, DEFAULT_LAYERED_CHECKPOINT } from './comfyui-image-provider';
import { characterPosePng } from './character-view';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';

const directory=path.resolve(process.cwd(),'..','comfyui-workflows');
const load=async(name:string)=>JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));
const options=(key:string,values:string[])=>({input:{required:{[key]:[values]}}});
const poseModel='control_v11p_sd15_openpose_fp16.safetensors';
describe('layered 2D generation setup and pose conditioning',()=>{
  let original:NodeJS.ProcessEnv;
  const provider=new ComfyUiImageProvider({} as never);
  beforeEach(()=>{
    original=process.env;
    process.env={...original,COMFYUI_ENABLED:'true',COMFYUI_WORKFLOW_PATH:path.join(directory,'scene-image.json')};
    delete process.env.COMFYUI_LAYERED_2D_CHECKPOINT;delete process.env.COMFYUI_LAYERED_2D_STEPS;
    process.env.COMFYUI_SAMPLER='euler';
    process.env.COMFYUI_STEPS='5';
    process.env.COMFYUI_CHECKPOINT='v1-5-pruned-emaonly.safetensors';
  });
  afterEach(()=>{process.env=original;jest.restoreAllMocks()});
  const request={prompt:'colored full body',layered2d:true,layeredPose:'front' as const,poseFilename:'pose.png',width:512,height:768};
  it('requires a fresh pose-only graph and uses dedicated image settings',async()=>{
    const graph=await load('layered-2d-character.json');
    const prepared=provider['prepareWorkflow'](graph,request);
    expect(prepared.settings).toMatchObject({checkpoint:DEFAULT_LAYERED_CHECKPOINT,poseGuided:true,layeredPose:'front',sampler:'dpmpp_2m',steps:28,referenceConditioning:false});
    expect(prepared.workflow['14']).toMatchObject({inputs:{image:'pose.png'}});
    expect(prepared.workflow['3']).toMatchObject({inputs:{model:['4',0],positive:['16',0],negative:['16',1],denoise:1,scheduler:'karras'}});
    const bad=await load('layered-2d-character.json');bad['3'].inputs.negative=['7',0];
    expect(()=>provider['prepareWorkflow'](bad,request)).toThrow('both sampler conditionings');
    await expect(load('scene-image.json').then(raw=>provider['prepareWorkflow'](raw,request))).rejects.toThrow('pose guide');
  });
  it('requires both pose guidance and reference adapter for variants',async()=>{
    const variant={...request,layeredPose:'back' as const,requireReference:true,freshReference:true,referenceFilename:'approved.png',referenceSubject:'character' as const};
    const prepared=provider['prepareWorkflow'](await load('layered-2d-character-reference.json'),variant);
    expect(prepared.settings).toMatchObject({poseGuided:true,referenceConditioning:true,layeredPose:'back'});
    expect(prepared.workflow['13']).toMatchObject({inputs:{image:['10',0],weight:.65}});
    const graph=await load('layered-2d-character-reference.json');graph['13'].inputs.model=['8',0];
    expect(()=>provider['prepareWorkflow'](graph,variant)).toThrow('approved identity adapter');
  });
  it('checks the real ControlNet file and checkpoint before a layered job',async()=>{
    const graph=await load('layered-2d-character.json');
    const info:Record<string,unknown>=Object.fromEntries(Object.values(graph).map((node:any)=>[node.class_type,{}]));
    info.CheckpointLoaderSimple=options('ckpt_name',[DEFAULT_LAYERED_CHECKPOINT]);
    info.KSampler=options('sampler_name',['dpmpp_2m']);
    info.ControlNetLoader=options('control_net_name',[]);
    jest.spyOn(global,'fetch').mockImplementation(async()=>new Response(JSON.stringify(info)));
    await expect(provider.configurationCheck({status:'healthy'},false,undefined,false,false,true,'front')).resolves.toMatchObject({state:'blocked',detail:expect.stringContaining(poseModel)});
    info.ControlNetLoader=options('control_net_name',[poseModel]);
    await expect(provider.configurationCheck({status:'healthy'},false,undefined,false,false,true,'front')).resolves.toMatchObject({state:'checks_passed',workflow:'layered-2d-character.json',checkpoint:DEFAULT_LAYERED_CHECKPOINT});
  });
  it('uploads a real head-to-toe guide and submits the dedicated illustrated workflow',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'layered-pose-'));
    process.env.MEDIA_STORAGE_PATH=root;
    const guide=characterPosePng('front',512,768,.82);
    const graph=await load('layered-2d-character.json');
    const info:Record<string,unknown>=Object.fromEntries(Object.values(graph).map((node:any)=>[node.class_type,{}]));
    info.CheckpointLoaderSimple=options('ckpt_name',[DEFAULT_LAYERED_CHECKPOINT]);
    info.KSampler=options('sampler_name',['dpmpp_2m']);
    info.ControlNetLoader=options('control_net_name',[poseModel]);
    let submittedId='',uploads=0;
    const client=new ComfyUiImageProvider({runExclusive:async(fn:any)=>fn({recordProviderJob:async(id:string)=>submittedId=id})} as never);
    jest.spyOn(global,'fetch').mockImplementation(async(url,init)=>{
      const endpoint=new URL(String(url)).pathname;
      if(endpoint==='/system_stats')return new Response('{}');
      if(endpoint==='/object_info')return new Response(JSON.stringify(info));
      if(endpoint==='/upload/image'){
        uploads++;
        const actual=Buffer.from(await ((init!.body as FormData).get('image') as Blob).arrayBuffer());
        expect(actual).toEqual(guide);
        return new Response(JSON.stringify({name:'pose.png',subfolder:''}));
      }
      if(endpoint==='/prompt'){
        const body=JSON.parse(String(init?.body));
        expect(body.prompt['4'].inputs.ckpt_name).toBe(DEFAULT_LAYERED_CHECKPOINT);
        expect(body.prompt['14'].inputs.image).toBe('pose.png');
        expect(body.prompt['3'].inputs.positive).toEqual(['16',0]);
        expect(body.prompt['3'].inputs.negative).toEqual(['16',1]);
        return new Response(JSON.stringify({prompt_id:body.prompt_id}));
      }
      if(endpoint.startsWith('/history/'))return new Response(JSON.stringify({[submittedId]:{status:{status_str:'success',completed:true},outputs:{save:{images:[{filename:'result.png'}]}}}}));
      if(endpoint==='/queue')return new Response(JSON.stringify({queue_running:[],queue_pending:[]}));
      if(endpoint==='/view')return new Response(new Uint8Array(guide));
      throw new Error('Unexpected request '+endpoint);
    });
    try{
      const {poseFilename,...input}=request;
      const result=await client.generate(input);
      expect(uploads).toBe(1);
      expect(result.metadata).toMatchObject({workflow:'layered-2d-character.json',poseGuided:true,checkpoint:DEFAULT_LAYERED_CHECKPOINT});
      expect(result.providerModel).toBe(DEFAULT_LAYERED_CHECKPOINT);
      expect(characterPosePng('side-full',512,768).equals(guide)).toBe(false);
    }finally{await fs.rm(root,{recursive:true,force:true})}
  });
  it('blocks inference before uploading or submitting when the illustration checkpoint is missing',async()=>{
    const graph=await load('layered-2d-character.json');
    const info:Record<string,unknown>=Object.fromEntries(Object.values(graph).map((node:any)=>[node.class_type,{}]));
    info.CheckpointLoaderSimple=options('ckpt_name',['v1-5-pruned-emaonly.safetensors']);
    info.KSampler=options('sampler_name',['dpmpp_2m']);
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async(url)=>new Response(String(url).endsWith('/object_info')?JSON.stringify(info):'{}'));
    await expect(provider.generate(request)).rejects.toThrow('setup-layered-2d.ps1');
    expect(fetch.mock.calls.map(([url])=>new URL(String(url)).pathname)).toEqual(['/system_stats','/object_info']);
  });
});
