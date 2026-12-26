import { CharacterStudioService } from './character-studio.service';
import { EpisodeService } from '../episode/episode.service';
import { CreativeService } from './creative.service';
import { characterFields, characterPrompt, characterNegativePrompt, CHARACTER_VIEWS, parseCharacterProfile, missingCharacterFields, requireApprovedViews, requireCompleteSheet } from './character-sheet';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const profile=parseCharacterProfile({
  role:'Protagonist',age:'32',gender:'Male',region:'North Indian',height:'174 cm',build:'Slightly lean',face:'Oval',skinTone:'Medium warm-brown',eyes:'Dark brown',hair:'Black, left part',
  identifyingFeatures:'Small mole below right cheekbone',upperClothing:'Charcoal winter jacket',lowerClothing:'Dark navy jeans',footwear:'Brown lace-up shoes',personality:'Restrained',voiceDirection:'Natural Hindi',visualStyle:'Cinematic realism',
});
const assets=CHARACTER_VIEWS.map((v,i)=>({id:'id'+i,kind:v.key,relativePath:v.key+'.png',mimeType:'image/png',metadata:{review:'APPROVED',sha256:'abc',sourceReferenceId:i?'id0':undefined,sourceWardrobeId:i>1?'id1':undefined}}));
describe('character sheet',()=>{
  it('maps structured fields independently and preserves visual identity in prompts',()=>{
    expect(missingCharacterFields(profile)).toEqual([]);
    expect(characterFields(profile).appearance).toContain('Small mole below right cheekbone');
    expect(characterFields(profile).clothing).toBe('Charcoal winter jacket; Dark navy jeans; Brown lace-up shoes');
    expect(characterFields(profile).personality).toBe('Restrained');
    expect(characterPrompt('Arvind',profile,'back')).toContain('rear view');
    expect(characterPrompt('Arvind',profile,'fear')).toContain('Small mole below right cheekbone');
    expect(missingCharacterFields(parseCharacterProfile({}))).toContain('age');
  });
  it('prioritizes the view framing, avoids facial prompts on the rear view, and includes review feedback',()=>{
    const front=characterPrompt('Arvind',profile,'front');
    expect(front.toLowerCase().startsWith('wide full-length front view')).toBe(true);
    expect(front).toContain('Brown lace-up shoes');
    const back=characterPrompt('Arvind',profile,'back');
    expect(back).not.toContain('Small mole below right cheekbone');
    expect(back).not.toContain('Dark brown');
    expect(characterNegativePrompt('back')).toContain('visible face');
    expect(characterNegativePrompt('front')).toContain('cropped feet');
    expect(characterNegativePrompt('profile')).toContain('both eyes visible');
    expect(characterPrompt('Arvind',profile,'pose','Show both shoes')).toContain('Correction note: Show both shoes');
  });
  it('rejects empty, unapproved or stale dependent views',()=>{
    expect(()=>requireApprovedViews([])).toThrow('Approve the identity portrait');
    expect(()=>requireApprovedViews(assets.slice(0,7))).toThrow('Seated pose');
    expect(()=>requireApprovedViews(assets.map(a=>a.kind==='back'?{...a,metadata:{...a.metadata,sourceReferenceId:'old'}}:a))).toThrow('Reference changed');
    expect(requireApprovedViews(assets)).toHaveLength(8);
    const stale=assets.map(a=>a.kind==='back'?{...a,metadata:{...a.metadata,sourceWardrobeId:'old'}}:a);
    expect(()=>requireApprovedViews(stale)).toThrow('Wardrobe reference changed');
    expect(requireApprovedViews(stale,false)).toHaveLength(8); // historical immutable versions only
  });
  it('refuses final approval before visuals are produced',async()=>{
    const tx={character:{findFirst:jest.fn().mockResolvedValue({versions:[{version:1,approved:false,profile,assets:[]}]})},approval:{updateMany:jest.fn()}};
    const service=new CreativeService({approval:{findFirst:jest.fn().mockResolvedValue({status:'PENDING',entityType:'CHARACTER',entityId:'id',version:1})},$transaction:async(fn:any)=>fn(tx)} as never);
    await expect(service.reviewApproval('owner','approval',{status:'APPROVED'})).rejects.toThrow('Approve the identity portrait');
    expect(tx.approval.updateMany).not.toHaveBeenCalled();
  });
  it('rejects non-current revisions and cross-channel generation before calling the provider',async()=>{
    const provider={generate:jest.fn()};
    const prisma={character:{findFirst:jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({versions:[{version:2}]})}};
    const service=new CharacterStudioService(prisma as never,provider as never,{} as never,{} as never);
    await expect(service.generate('owner','other','id',1,'reference',{revision:0})).rejects.toThrow('Character not found');
    await expect(service.generate('owner','channel','id',1,'reference',{revision:0})).rejects.toThrow('latest character revision');
    expect(provider.generate).not.toHaveBeenCalled();
  });
  it('checks compiled sheet manifest and image bytes',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'character-sheet-'));
    try{
      const sha=createHash('sha256').update('fixture').digest('hex');
      const live=assets.map(a=>({...a,metadata:{...a.metadata,sha256:sha}}));
      const sheet={id:'sheet',kind:'sheet',relativePath:'sheet.png',mimeType:'image/png',metadata:{sha256:sha,sourceViewIds:live.map(a=>a.id)}};
      await Promise.all([...live,sheet].map(a=>fs.writeFile(path.join(root,a.relativePath),'fixture')));
      await expect(requireCompleteSheet(root,profile,live)).rejects.toThrow('Compile the complete character sheet');
      await expect(requireCompleteSheet(root,profile,[...live,sheet])).resolves.toMatchObject({master:live[0],sheet});
      await fs.writeFile(path.join(root,live[0].relativePath),'changed');
      await expect(requireCompleteSheet(root,profile,[...live,sheet])).rejects.toThrow('missing or changed');
    }finally{await fs.rm(root,{recursive:true,force:true})}
  });
  it('rejects an approved character from another channel when linking to an episode',async()=>{
    const versionFind=jest.fn().mockResolvedValue(null);
    const plan={revision:1,approvedStages:['story'],content:{characters:[{id:'CHAR001',name:'Arvind',role:'Protagonist',age:'32',appearance:'Oval face',clothing:'Jacket',hairstyle:'Black',skinTone:'Brown',personality:'Reserved',voice:'Hindi',expressions:[],poses:[]}]},references:{}};
    const service=new EpisodeService({videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})},characterVersion:{findFirst:versionFind}} as never,{} as never,{} as never,{} as never);
    const versionId='b6bc4112-28e2-4bdc-8e09-00b47acc6513';
    await expect(service.useLibraryCharacter('owner','channel','project',{revision:1,characterId:'CHAR001',versionId})).rejects.toThrow('Approved character revision not found');
    expect(versionFind).toHaveBeenCalledWith(expect.objectContaining({where:{id:versionId,approved:true,character:{ownerId:'owner',channelId:'channel',status:'ACTIVE'}}}));
  });
  // Optional actual FFmpeg integration, enabled explicitly on machines with ffmpeg/ffprobe installed.
  (process.env.TEST_FFMPEG==='1'?it:it.skip)('compiles the eight approved views into a real 1280x960 PNG',async()=>{
    const root=await fs.mkdtemp(path.join(tmpdir(),'character-sheet-media-')),previous=process.env.MEDIA_STORAGE_PATH;
    process.env.MEDIA_STORAGE_PATH=root;
    try{
      const exec=promisify(execFile);
      await exec('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=64x96','-frames:v','1','-threads','1',path.join(root,'fixture.png')]);
      const sha=createHash('sha256').update(await fs.readFile(path.join(root,'fixture.png'))).digest('hex');
      const live=assets.map(a=>({...a,relativePath:'fixture.png',metadata:{...a.metadata,sha256:sha}}));
      const current={id:'version',version:1,sheetRevision:0,approved:false,profile,assets:live};
      const tx={characterVersion:{updateMany:jest.fn().mockResolvedValue({count:1})},characterAsset:{updateMany:jest.fn(),create:jest.fn(async({data})=>({...data,id:'sheet'}))}};
      const service=new CharacterStudioService({character:{findFirst:jest.fn().mockResolvedValue({name:'Arvind',status:'DRAFT',versions:[current]})},approval:{findFirst:jest.fn().mockResolvedValue({status:'PENDING'})},$transaction:async(fn:any)=>fn(tx)} as never,{} as never,{} as never,{} as never);
      const result=await service.compile('owner','channel','char',1,{revision:0});
      const output=await exec('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0',path.join(root,result.asset.relativePath)]);
      expect(output.stdout.trim()).toBe('1280,960');
      expect(result.revision).toBe(1);
      await expect(requireCompleteSheet(root,profile,[...live,result.asset])).resolves.toBeDefined();
      const fakeProvider={healthCheck:jest.fn(),configurationCheck:jest.fn().mockResolvedValue({state:'checks_passed'}),generate:jest.fn().mockResolvedValue({relativePath:'fixture.png',providerName:'comfyui',metadata:{seed:123}})};
      const generation=new CharacterStudioService({character:{findFirst:jest.fn().mockResolvedValue({name:'Arvind',status:'DRAFT',versions:[{...current,assets:[]}]})},approval:{findFirst:jest.fn().mockResolvedValue({status:'PENDING'})},$transaction:async(fn:any)=>fn(tx)} as never,fakeProvider as never,{} as never,{} as never);
      const generated=await generation.generate('owner','channel','char',1,'reference',{revision:0});
      expect(generated.asset).toMatchObject({kind:'reference',metadata:{review:'PENDING',provider:'comfyui',seed:123}});
      const pixels=await fs.readFile(path.join(root,generated.asset.relativePath));
      expect(pixels.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))).toBe(true);
      expect(fakeProvider.generate).toHaveBeenCalledWith(expect.objectContaining({width:512,height:768,prompt:expect.stringContaining('Small mole below right cheekbone')}));
    }finally{if(previous===undefined)delete process.env.MEDIA_STORAGE_PATH;else process.env.MEDIA_STORAGE_PATH=previous;await fs.rm(root,{recursive:true,force:true})}
  },30000);
});
