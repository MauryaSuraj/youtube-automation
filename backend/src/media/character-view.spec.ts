import { ComfyUiImageProvider } from './comfyui-image-provider';
import { characterPosePng } from './character-view';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
const dir=path.resolve(process.cwd(),'..','comfyui-workflows');
const load=async(name:string)=>JSON.parse(await fs.readFile(path.join(dir,name),'utf8'));
describe('character view workflows',()=>{
  const provider=new ComfyUiImageProvider({} as never);
  const request={prompt:'test',referenceFilename:'master.png',poseFilename:'guide.png',requireReference:true,width:448,height:672};
  it('selects a separate fresh-latent graph rather than the episode img2img graph',async()=>{
    const prepared=provider['prepareWorkflow'](await load('character-dual-pose.json'),{...request,wardrobeFilename:'wardrobe.png',characterView:'profile'});
    expect(prepared.settings).toMatchObject({referenceConditioning:true,referenceMethod:'adapter',characterView:'profile',poseGuided:true,wardrobeConditioned:true,characterReferenceWeight:0.4});
    expect(prepared.workflow['3']).toMatchObject({inputs:{denoise:1,latent_image:['5',0],model:['19',0]}});
    expect(prepared.workflow['13']).toMatchObject({inputs:{weight:0.4,end_at:0.55,image:['10',0]}});
    expect(prepared.workflow['10']).toMatchObject({inputs:{image:'master.png'}});
    await expect(load('episode-reference-img2img.json').then(graph=>provider['prepareWorkflow'](graph,{...request,characterView:'profile'}))).rejects.toThrow('fresh EmptyLatentImage');
  });
  it('feeds a distinct pose image through ControlNet to both sampler conditionings for body views',async()=>{
    for(const view of ['front','back','pose'] as const){
      const graph=await load(view==='front'?'character-view-pose.json':'character-dual-pose.json');
      const prepared=provider['prepareWorkflow'](graph,{...request,wardrobeFilename:view==='front'?undefined:'wardrobe.png',characterView:view});
      expect(prepared.settings).toMatchObject({characterView:view,poseGuided:true,width:448,height:672});
      expect(prepared.workflow['14']).toMatchObject({inputs:{image:'guide.png'}});
      expect(prepared.workflow['16']).toMatchObject({inputs:{image:['14',0],control_net:['15',0]}});
      expect(prepared.workflow['3']).toMatchObject({inputs:{positive:['16',0],negative:['16',1],latent_image:['5',0]}});
    }
    const disconnected=await load('character-view-pose.json');disconnected['3'].inputs.positive=['6',0];
    expect(()=>provider['prepareWorkflow'](disconnected,{...request,characterView:'front'})).toThrow('pose guide must be connected');
  });
  it('requires an actual reference adapter graph and forbids an unconditioned pose view',async()=>{
    const disconnected=await load('character-dual-pose.json');disconnected['19'].inputs.model=['4',0];
    expect(()=>provider['prepareWorkflow'](disconnected,{...request,wardrobeFilename:'wardrobe.png',characterView:'anger'})).toThrow('disconnected');
    const graph=await load('character-view-ipadapter.json');
    expect(()=>provider['prepareWorkflow'](graph,{...request,characterView:'front'})).toThrow('pose guide must be connected');
  });
  it('uses body-specific positive and negative geometry guides at the exact vertical canvas size',()=>{
    const front=characterPosePng('front',448,672),back=characterPosePng('back',448,672),seated=characterPosePng('pose',448,672);
    for(const png of [front,back,seated]){
      expect(png.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]));
      expect(png.readUInt32BE(16)).toBe(448);expect(png.readUInt32BE(20)).toBe(672);
    }
    expect(front.equals(back)).toBe(false);expect(front.equals(seated)).toBe(false);
  });
  (process.env.TEST_FFMPEG==='1'?it:it.skip)('decodes all pose-guidance PNGs as real images',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'pose-png-'));
    try{for(const view of ['front','back','pose','profile','side-full','three-quarter','fear','anger'] as const){
      const file=path.join(root,view+'.png');await fs.writeFile(file,characterPosePng(view,448,672));
      await promisify(execFile)('ffmpeg',['-v','error','-xerror','-i',file,'-frames:v','1','-f','null','-']);
    }}finally{await fs.rm(root,{recursive:true,force:true})}
  },30000);
  it('uploads the master and the real target pose then submits the connected graph with both filenames',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'character-provider-')),old=process.env;
    process.env={...old,COMFYUI_ENABLED:'true',COMFYUI_WORKFLOW_PATH:path.join(dir,'scene-image.json'),MEDIA_STORAGE_PATH:root};
    delete process.env.COMFYUI_CHARACTER_POSE_WORKFLOW_PATH;
    delete process.env.COMFYUI_CHECKPOINT;delete process.env.COMFYUI_SAMPLER;delete process.env.COMFYUI_STEPS;
    const master=characterPosePng('front',448,672);
    const rear=characterPosePng('back',448,672);
    await fs.writeFile(path.join(root,'master.png'),master);
    await fs.writeFile(path.join(root,'wardrobe.png'),master);
    let uploads=0,submittedId='';
    const imageProvider=new ComfyUiImageProvider({runExclusive:async(fn:any)=>fn({recordProviderJob:async(id:string)=>{submittedId=id;}})} as never);
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async(url,init)=>{
      const endpoint=new URL(String(url)).pathname;
      if(endpoint==='/system_stats')return new Response('{}');
      if(endpoint==='/upload/image'){
        const file=(init!.body as FormData).get('image') as Blob;
        const bytes=Buffer.from(await file.arrayBuffer());
        uploads++;expect(bytes.equals(uploads<=2?master:rear)).toBe(true);
        return new Response(JSON.stringify({name:uploads===1?'approved.png':uploads===2?'wardrobe-guide.png':'rear-guide.png',subfolder:''}));
      }
      if(endpoint==='/prompt'){
        const body=JSON.parse(String(init?.body));
        expect(body.prompt['10'].inputs.image).toBe('approved.png');
        expect(body.prompt['17'].inputs.image).toBe('wardrobe-guide.png');
        expect(body.prompt['19'].inputs.model).toEqual(['13',0]);
        expect(body.prompt['14'].inputs.image).toBe('rear-guide.png');
        expect(body.prompt['3'].inputs.latent_image).toEqual(['5',0]);
        expect(body.prompt['13'].inputs.weight).toBe(0.25);
        return new Response(JSON.stringify({prompt_id:body.prompt_id}));
      }
      if(endpoint.startsWith('/history/'))return new Response(JSON.stringify({[submittedId]:{status:{status_str:'success',completed:true},outputs:{save:{images:[{filename:'result.png'}]}}}}));
      if(endpoint==='/queue')return new Response(JSON.stringify({queue_running:[],queue_pending:[]}));
      if(endpoint==='/view')return new Response(new Uint8Array(rear));
      throw new Error('Unexpected request '+endpoint);
    });
    try{
      const result=await imageProvider.generate({prompt:'wide rear view',negativePrompt:'visible face',characterView:'back',requireReference:true,characterReferencePaths:['master.png'],wardrobeReferencePath:'wardrobe.png',width:448,height:672});
      expect(uploads).toBe(3);
      expect(result.metadata).toMatchObject({characterView:'back',poseGuided:true,referenceMethod:'adapter'});
      expect(await fs.readFile(path.join(root,result.relativePath))).toEqual(rear);
    }finally{fetch.mockRestore();process.env=old;await fs.rm(root,{recursive:true,force:true})}
  });
  it('preflights the actual adapter and pose checkpoints rather than silently falling back',async()=>{
    const old=process.env;process.env={...old,COMFYUI_ENABLED:'true',COMFYUI_WORKFLOW_PATH:path.join(dir,'scene-image.json')};
    delete process.env.COMFYUI_CHARACTER_VIEW_WORKFLOW_PATH;delete process.env.COMFYUI_CHARACTER_POSE_WORKFLOW_PATH;
    delete process.env.COMFYUI_CHECKPOINT;delete process.env.COMFYUI_SAMPLER;delete process.env.COMFYUI_STEPS;
    const graph=await load('character-view-pose.json');
    const info:Record<string,unknown>=Object.fromEntries(Object.values(graph).map((node:any)=>[node.class_type,{}]));
    const choices=(key:string,value:string[])=>({input:{required:{[key]:[value]}}});
    info.CheckpointLoaderSimple=choices('ckpt_name',['v1-5-pruned-emaonly.safetensors']);info.KSampler=choices('sampler_name',['euler']);
    info.CLIPVisionLoader=choices('clip_name',['CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors']);
    info.IPAdapterModelLoader=choices('ipadapter_file',['ip-adapter-plus-face_sd15.safetensors']);
    info.ControlNetLoader=choices('control_net_name',[]);
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async()=>new Response(JSON.stringify(info)));
    try{
      await expect(provider.configurationCheck({status:'healthy'},true,'front')).resolves.toMatchObject({state:'blocked',detail:expect.stringContaining('control_v11p_sd15_openpose_fp16')});
      info.ControlNetLoader=choices('control_net_name',['control_v11p_sd15_openpose_fp16.safetensors']);
      await expect(provider.configurationCheck({status:'healthy'},true,'back')).resolves.toMatchObject({state:'blocked',detail:expect.stringContaining('ip-adapter-plus_sd15')});
      info.IPAdapterModelLoader=choices('ipadapter_file',['ip-adapter-plus-face_sd15.safetensors','ip-adapter-plus_sd15.safetensors']);
      await expect(provider.configurationCheck({status:'healthy'},true,'back')).resolves.toMatchObject({state:'checks_passed',workflow:'character-dual-pose.json'});
      await expect(provider.configurationCheck({status:'healthy'},true,'front')).resolves.toMatchObject({state:'checks_passed',workflow:'character-view-pose.json'});
    }finally{fetch.mockRestore();process.env=old}
  });
});
