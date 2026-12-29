import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareCutout,validateCutout,CutoutInvalidError,CutoutServiceUnavailableError,cutoutHealth } from './cutout-preparation';
import { createHash } from 'node:crypto';
import { EpisodeService } from './episode.service';

const available=(()=>{try{execFileSync('python3',['-c','import PIL']);return true}catch{return false}})();
(available?describe:describe.skip)('cutout preparation and reference approval',()=>{
  let root:string;
  const existingUrl=process.env.CUTOUT_SERVICE_URL;
  beforeEach(()=>{delete process.env.CUTOUT_SERVICE_URL;});
  afterEach(()=>{jest.restoreAllMocks();if(existingUrl===undefined)delete process.env.CUTOUT_SERVICE_URL;else process.env.CUTOUT_SERVICE_URL=existingUrl;});
  beforeAll(async()=>{
    root=await fs.mkdtemp(path.join(tmpdir(),'cutout-prep-test-'));
    execFileSync('python3',['-c',`from PIL import Image, ImageDraw
import sys, os
root=sys.argv[1]
for name,color in [('white',(240,240,240)),('green',(0,255,0)),('blank',(240,240,240)),('scene',(240,240,240))]:
 im=Image.new('RGB',(200,300),color); d=ImageDraw.Draw(im)
 if name=='scene':
  d.rectangle((0,100,199,299),fill=(65,65,65))
 elif name!='blank':
  d.ellipse((75,20,125,75),fill=(165,112,81))
  d.rectangle((65,76,135,205),fill=(25,40,70))
  d.rectangle((77,205,94,280),fill=(30,40,50))
  d.rectangle((106,205,123,280),fill=(30,40,50))
  d.rectangle((95,112,105,122),fill=(240,240,240)) # isolated light shirt detail
 im.save(os.path.join(root,name+'.png'))
`,root]);
  });
  afterAll(async()=>{if(root)await fs.rm(root,{recursive:true,force:true});});
  it('makes a genuine transparent PNG from a plain light background and keeps disconnected white details and canvas',async()=>{
    const source=path.join(root,'white.png');
    await expect(validateCutout(source)).rejects.toBeInstanceOf(CutoutInvalidError);
    const bytes=await prepareCutout(source),dest=path.join(root,'prepared.png');await fs.writeFile(dest,bytes);
    await expect(validateCutout(dest)).resolves.toBeUndefined();
    execFileSync('python3',['-c',`from PIL import Image
import sys
im=Image.open(sys.argv[1])
assert im.mode=='RGBA' and im.size==(200,300)
assert im.getpixel((0,0))[3]==0
assert im.getpixel((100,117))[3]==255
assert im.getpixel((85,260))[3]==255
`,dest]);
  });
  it('keeps green screen support and blocks blank frames and scenes',async()=>{
    const dest=path.join(root,'green-prepared.png');await fs.writeFile(dest,await prepareCutout(path.join(root,'green.png')));
    await expect(validateCutout(dest)).resolves.toBeUndefined();
    await expect(prepareCutout(path.join(root,'blank.png'))).rejects.toBeInstanceOf(CutoutInvalidError);
    await expect(prepareCutout(path.join(root,'scene.png'))).rejects.toBeInstanceOf(CutoutInvalidError);
  });
  it('uses neural fallback only after local validation and requires actual alpha on the original canvas',async()=>{
    const source=path.join(root,'scene.png');
    const prepared=await prepareCutout(path.join(root,'white.png'));
    const fetchMock=jest.spyOn(global,'fetch').mockResolvedValue(new Response(new Uint8Array(prepared),{headers:{'content-type':'image/png'}}));
    process.env.CUTOUT_SERVICE_URL='http://cutout:5003';
    await expect(prepareCutout(path.join(root,'green.png'))).resolves.toBeInstanceOf(Buffer);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await prepareCutout(source)).toEqual(prepared);
    expect(fetchMock).toHaveBeenCalledWith('http://cutout:5003/segment',expect.objectContaining({method:'POST',body:new Uint8Array(await fs.readFile(source))}));
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(await fs.readFile(path.join(root,'white.png'))),{headers:{'content-type':'image/png'}}));
    await expect(prepareCutout(source)).rejects.toBeInstanceOf(CutoutInvalidError);
  });
  it('classifies neural failures without blessing an opaque result',async()=>{
    const source=path.join(root,'scene.png');
    process.env.CUTOUT_SERVICE_URL='http://cutout:5003';
    const fetchMock=jest.spyOn(global,'fetch');
    for(const status of [422,413,409,503]){
      fetchMock.mockResolvedValueOnce(new Response('{}',{status}));
      await expect(prepareCutout(source)).rejects.toBeInstanceOf(status===422||status===413?CutoutInvalidError:CutoutServiceUnavailableError);
    }
    fetchMock.mockRejectedValueOnce(new Error('connection failed'));
    await expect(prepareCutout(source)).rejects.toBeInstanceOf(CutoutServiceUnavailableError);
  });
  it('shows the service-specific reason when an isolated foreground is clipped',async()=>{
    const source=path.join(root,'scene.png');
    process.env.CUTOUT_SERVICE_URL='http://cutout:5003';
    const error='The foreground is clipped by an image edge. Regenerate with space around the full body.';
    const body=JSON.stringify({error});
    jest.spyOn(global,'fetch').mockResolvedValue(new Response(body,{status:422,headers:{'content-type':'application/json','content-length':String(Buffer.byteLength(body))}}));
    await expect(prepareCutout(source)).rejects.toThrow('foreground is clipped by an image edge');
  });
  it('distinguishes a reachable cold AI service from a loaded model',async()=>{
    process.env.CUTOUT_SERVICE_URL='http://cutout:5003';
    jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(JSON.stringify({status:'ready',model:'u2net',modelLoaded:false,busy:false})));
    await expect(cutoutHealth()).resolves.toMatchObject({state:'available',model:'u2net'});
  });
  it('prepares newly generated references before showing the draft, and retains a complex image for replacement',async()=>{
    const before=process.env.MEDIA_STORAGE_PATH;process.env.MEDIA_STORAGE_PATH=root;
    const key='character:CHAR01';
    const character={id:'CHAR01',name:'Arvind',role:'Lead',age:'32',appearance:'Photorealistic head-and-shoulders portrait, middle-aged man, thick beard',clothing:'Navy shirt, trousers, brown shoes',hairstyle:'Short',skinTone:'Brown',personality:'Quiet',voice:'Male',expressions:[],poses:[]};
    const plan={projectId:'project',revision:1,brief:{premise:'Story',genre:'horror',durationSeconds:60,style:'Old pencil sketch portrait',visualMode:'layered-2d',language:'hi',aspectRatio:'16:9'},content:{characters:[character]},references:{}};
    const generate=jest.fn();
    const service=new EpisodeService({videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})}} as never,{} as never,{} as never,{generate} as never);
    const storeReference=jest.fn().mockImplementation(async(_p,_k,bytes:Buffer,_metadata?:unknown)=>bytes);
    Object.assign(service,{storeReference});
    try{
      for(const original of ['white','scene']){
        const name='generated-'+original+'.png';
        await fs.copyFile(path.join(root,original+'.png'),path.join(root,name));
        generate.mockResolvedValueOnce({relativePath:name,providerModel:'arthemy-comics-v07baked.safetensors',metadata:{workflow:'layered-2d-character.json',poseGuided:true,seed:123}});
        const buffer=await service.generateReference('owner','channel','project',key,{revision:1}) as unknown as Buffer;
        if(original==='white'){
          const dest=path.join(root,'auto-prepared.png');await fs.writeFile(dest,buffer);
          await expect(validateCutout(dest)).resolves.toBeUndefined();
        }else{
          expect(buffer.equals(await fs.readFile(path.join(root,'scene.png')))).toBe(true);
        }
        await expect(fs.stat(path.join(root,name))).rejects.toThrow();
      }
      expect(storeReference).toHaveBeenCalledTimes(2);
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({layered2d:true,layeredPose:'front',prompt:expect.stringContaining('colored 2D graphic novel animated film'),negativePrompt:expect.stringContaining('pencil sketch')}));
      expect(generate).toHaveBeenCalledWith(expect.objectContaining({prompt:expect.stringContaining('solid bright green studio backdrop')}));
      for(const [request] of generate.mock.calls){expect(request.prompt).not.toMatch(/Old pencil sketch portrait|photorealistic|head-and-shoulders|portrait/i);expect(request.prompt).toContain('thick beard');}
      expect(storeReference.mock.calls[0][3]).toMatchObject({generation:{checkpoint:'arthemy-comics-v07baked.safetensors',poseGuided:true,seed:123}});
      expect(storeReference.mock.calls[1][3]).toMatchObject({cutoutIssue:expect.any(String)});
    }finally{if(before===undefined)delete process.env.MEDIA_STORAGE_PATH;else process.env.MEDIA_STORAGE_PATH=before;}
  });
  it('rejects legacy non-character sprites before making an image request and rejects failed cutout approvals',async()=>{
    const generate=jest.fn();
    const key='character:CHAR01';
    const base={id:'CHAR01',name:'Door',role:'Haunted object',age:'Unknown',appearance:'Wooden door',clothing:'None',hairstyle:'None',skinTone:'None',personality:'None',voice:'None',expressions:[],poses:[]};
    const plan:any={projectId:'project',revision:3,brief:{premise:'Story',genre:'horror',durationSeconds:60,style:'2D',visualMode:'layered-2d',language:'hi',aspectRatio:'16:9'},content:{characters:[base]},references:{[key]:{path:'bad.png',mimeType:'image/png',sha256:'a'.repeat(64),approved:false,cutoutIssue:'Clipped'}}};
    const service=new EpisodeService({videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})}} as never,{} as never,{} as never,{generate} as never);
    await expect(service.generateReference('owner','channel','project',key,{revision:3})).rejects.toThrow('object or location');
    expect(generate).not.toHaveBeenCalled();
    await expect(service.reviewReference('owner','channel','project',key,{revision:3,approved:true})).rejects.toThrow('object or location');
    base.name='Arvind';
    await expect(service.reviewReference('owner','channel','project',key,{revision:3,approved:true})).rejects.toThrow('Resolve the cutout issue');
  });
  it('prepares an unapproved replacement through the scoped service and refuses approved or modified references',async()=>{
    const before=process.env.MEDIA_STORAGE_PATH;process.env.MEDIA_STORAGE_PATH=root;
    const key='character:CHAR01',sha256=createHash('sha256').update(await fs.readFile(path.join(root,'white.png'))).digest('hex');
    const ref={path:'white.png',mimeType:'image/png',sha256,approved:false};
    const character={id:'CHAR01',name:'Arvind',role:'Lead',age:'32',appearance:'Illustrated man',clothing:'Navy',hairstyle:'Short',skinTone:'Brown',personality:'Quiet',voice:'Male',expressions:[],poses:[]};
    const plan={projectId:'project',revision:3,brief:{premise:'Story',genre:'horror',durationSeconds:60,style:'2D',visualMode:'layered-2d',language:'hi',aspectRatio:'16:9'},content:{characters:[character]},references:{[key]:ref}};
    const findFirst=jest.fn().mockResolvedValue({episodePlan:plan});
    const service=new EpisodeService({videoProject:{findFirst}} as never,{} as never,{} as never,{} as never);
    const storeReference=jest.fn().mockResolvedValue('unapproved replacement');
    Object.assign(service,{storeReference});
    try{
      expect(await service.prepareReferenceCutout('owner','channel','project',key,{revision:3})).toBe('unapproved replacement');
      expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:'project',ownerId:'owner',channelId:'channel'}}));
      expect(storeReference).toHaveBeenCalledWith(plan,key,expect.any(Buffer));
      ref.approved=true;
      await expect(service.prepareReferenceCutout('owner','channel','project',key,{revision:3})).rejects.toThrow('Revoke approval');
      ref.approved=false;ref.sha256='a'.repeat(64);
      await expect(service.prepareReferenceCutout('owner','channel','project',key,{revision:3})).rejects.toThrow('changed on disk');
      expect(storeReference).toHaveBeenCalledTimes(1);
    }finally{if(before===undefined)delete process.env.MEDIA_STORAGE_PATH;else process.env.MEDIA_STORAGE_PATH=before;}
  });
});
