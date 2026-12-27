import { ConflictException, NotFoundException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { MediaCleanupService } from './media-cleanup.service';

const uuid=(n:number)=>'00000000-0000-4000-8000-'+n.toString().padStart(12,'0');
const owner=uuid(1),channel=uuid(2),foreign=uuid(3);
const image=(n:number)=>'channels/shared/images/'+uuid(n)+'.png';
const now=new Date('2026-12-27T12:00:00Z');
const asset=(n:number,file:number,extra:object={})=>({id:uuid(n),ownerId:owner,channelId:channel,scriptId:null,sceneId:null,characterId:null,status:'READY',kind:'SCENE_IMAGE',relativePath:image(file),metadata:{},updatedAt:now,...extra});
const job=(n:number,source:number)=>({id:uuid(n),ownerId:owner,channelId:channel,queueName:'image-generation',queueJobId:'job-'+n,status:'COMPLETED',updatedAt:now,payload:{assetId:uuid(source)}});
const renderPath=(n:number,j:number)=>'projects/'+uuid(n)+'/renders/'+uuid(j)+'/output/output.mp4';
function fixtures(){
 const media=[asset(10,110),asset(11,111,{metadata:{review:{status:'APPROVED'}}}),asset(12,112),asset(13,113),asset(14,114),asset(15,115,{ownerId:foreign,channelId:foreign}),asset(16,116,{relativePath:image(113),ownerId:foreign,channelId:foreign})];
 const jobs=[job(20,10)];
 const characters=[{id:uuid(30),relativePath:'character-sheets/'+uuid(130)+'/'+uuid(131)+'.png',kind:'archived:front',metadata:{review:'CHANGES_REQUESTED'},createdAt:now,characterVersion:{id:uuid(130),version:1,approved:false,sheetRevision:2,character:{id:uuid(31),ownerId:owner,channelId:channel,name:'Draft character'}}}];
 const renders=[{id:uuid(40),ownerId:owner,channelId:channel,scriptId:uuid(90),title:'Test video',status:'READY',workflowManaged:false,updatedAt:now,timeline:{},outputs:[{id:uuid(41),relativePath:renderPath(40,42),metadata:{}}],renderJobs:[{id:uuid(42),status:'COMPLETED',queueJobId:'render-job',updatedAt:now}],qualityChecks:[]}];
 const pending:any[]=[];
 const refs={plans:[{projectId:uuid(50),brief:{},content:{},references:{portrait:{path:image(112)}},revisions:[]}],scripts:[],scenes:[],versions:[],workflow:[],publications:[],branding:[],settings:[],protectedProjects:[],approvals:[],dispatches:[]};
 return {media,jobs,characters,renders,pending,...refs};
}
function setup(data:ReturnType<typeof fixtures>){
 const events:string[]=[];
 const delegate=(rows:any[])=>({findMany:jest.fn(async()=>rows),count:jest.fn(async()=>0),deleteMany:jest.fn(async({where})=>{const at=rows.findIndex(r=>r.id===where.id);if(at<0)return {count:0};rows.splice(at,1);return {count:1}})});
 const empty=()=>delegate([]);
 const db:any={
   channel:{findFirst:jest.fn(async({where})=>where.ownerId===owner&&where.id===channel?{id:channel,name:'Horror'}:null)},
   mediaAsset:delegate(data.media),mediaJob:delegate(data.jobs),characterAsset:delegate(data.characters),renderProject:delegate(data.renders),
   queueDispatch:delegate(data.dispatches),episodePlan:delegate(data.plans),script:delegate(data.scripts),scriptScene:delegate(data.scenes),
   characterVersion:{...delegate(data.versions),updateMany:jest.fn(async()=>({count:1}))},
   productionWorkflowStage:delegate(data.workflow),projectPublication:delegate(data.publications),
   channelBranding:delegate(data.branding),channelSettings:delegate(data.settings),videoProject:delegate(data.protectedProjects),approval:delegate(data.approvals),
   renderJob:empty(),automationRun:empty(),gpuReservation:empty(),
   auditLog:{create:jest.fn(async()=>({id:'audit'}))},
   mediaCleanupFile:{
     create:jest.fn(async({data:row})=>{const value={...row,id:uuid(500+data.pending.length),removedAt:null,errorMessage:null,createdAt:now};data.pending.push(value);return value}),
     findMany:jest.fn(async({where})=>data.pending.filter(r=>r.removedAt===null&&(!where.id||where.id.in.includes(r.id)))),
     count:jest.fn(async()=>data.pending.filter(r=>r.removedAt===null).length),
     updateMany:jest.fn(async({where,data:patch})=>{const row=data.pending.find(r=>r.id===where.id);Object.assign(row,patch);return {count:1}}),
   },
   $transaction:jest.fn(async(fn)=>{events.push('begin');const result=await fn(db);events.push('commit');return result}),
 };
 const gpu={status:jest.fn(async()=>({state:'idle'}))};
 const queue={requireInactiveEntry:jest.fn(async()=>undefined)};
 return {db,gpu,queue,events,service:new MediaCleanupService(db,gpu as never,queue as never)};
}

describe('reference-aware media cleanup',()=>{
 let root:string,previous:string|undefined;
 beforeEach(async()=>{previous=process.env.MEDIA_STORAGE_PATH;root=await fs.mkdtemp(path.join(tmpdir(),'media-cleanup-'));process.env.MEDIA_STORAGE_PATH=root});
 afterEach(async()=>{if(previous===undefined)delete process.env.MEDIA_STORAGE_PATH;else process.env.MEDIA_STORAGE_PATH=previous;await fs.rm(root,{recursive:true,force:true})});
 const put=async(root:string,relative:string,text='image')=>{await fs.mkdir(path.dirname(path.join(root,relative)),{recursive:true});await fs.writeFile(path.join(root,relative),text)};
 async function prepare(data:ReturnType<typeof fixtures>){for(const a of data.media)await put(root,a.relativePath);for(const a of data.characters)await put(root,a.relativePath);for(const r of data.renders)for(const o of r.outputs)await put(root,o.relativePath,'video')}
 it('lists only eligible owned files, protecting approvals, historical references and other channels',async()=>{
   const data=fixtures();await prepare(data);
   // A different filename in another channel resolves to the same physical file.
   const alias=image(150);await fs.symlink(path.join(root,image(114)),path.join(root,alias));data.media.push(asset(17,150,{ownerId:foreign,channelId:foreign}));
   const {service,db}=setup(data);
   await expect(service.preview(foreign,channel)).rejects.toBeInstanceOf(NotFoundException);
   expect(db.mediaAsset.findMany).not.toHaveBeenCalled();
   const preview=await service.preview(owner,channel);
   expect(preview.items.map(i=>i.id).sort()).toEqual([uuid(10),uuid(30),uuid(40)].sort());
   expect(preview.eligibleBytes).toBe(15);
 });
 it('deletes metadata and journal in one commit, then removes the physical file',async()=>{
   const data=fixtures();await prepare(data);const {service,db,queue,events}=setup(data);
   const item=(await service.preview(owner,channel)).items.find(i=>i.id===uuid(10))!;
   const original=db.$transaction.getMockImplementation();
   db.$transaction.mockImplementationOnce(async(fn:any)=>{
     const result=await original(fn);
     expect(await fs.readFile(path.join(root,image(110)),'utf8')).toBe('image'); // not unlinked before commit
     expect(data.pending).toHaveLength(1);return result;
   });
   const result=await service.execute(owner,channel,{confirmation:'DELETE FILES',selections:[item]});
   expect(result).toMatchObject({recordsDeleted:1,filesRemoved:1,bytesFreed:5,pendingCount:0});
   expect(queue.requireInactiveEntry).toHaveBeenCalledWith('image-generation','job-20');
   expect(events).toEqual(['begin','commit','begin','commit']);
   await expect(fs.stat(path.join(root,image(110)))).rejects.toMatchObject({code:'ENOENT'});
   expect(await fs.readFile(path.join(root,image(111)),'utf8')).toBe('image');
 });
 it('retains a durable pending entry when removal is interrupted, then retries safely',async()=>{
   const data=fixtures();await prepare(data);const {service,gpu}=setup(data);
   const item=(await service.preview(owner,channel)).items.find(i=>i.id===uuid(10))!;
   gpu.status.mockResolvedValueOnce({state:'idle'}).mockResolvedValueOnce({state:'reserved'});
   const result=await service.execute(owner,channel,{confirmation:'DELETE FILES',selections:[item]});
   expect(result).toMatchObject({recordsDeleted:1,filesRemoved:0,pendingCount:1});
   expect(await fs.readFile(path.join(root,image(110)),'utf8')).toBe('image');
   await expect(service.retry(owner,channel)).resolves.toMatchObject({filesRemoved:1,pendingCount:0,bytesFreed:5});
 });
 it('retains a changed file after metadata commit and refuses stale or newly referenced selections',async()=>{
   const data=fixtures();await prepare(data);const {service,db,gpu}=setup(data);
   const item=(await service.preview(owner,channel)).items.find(i=>i.id===uuid(10))!;
   data.plans.push({projectId:uuid(51),brief:{},content:{},references:{portrait:{path:image(110)}},revisions:[]});
   await expect(service.execute(owner,channel,{confirmation:'DELETE FILES',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
   expect(db.mediaAsset.deleteMany).not.toHaveBeenCalled();
   data.plans.pop();
   gpu.status.mockResolvedValueOnce({state:'idle'}).mockResolvedValueOnce({state:'reserved'});
   await service.execute(owner,channel,{confirmation:'DELETE FILES',selections:[item]});
   await fs.writeFile(path.join(root,image(110)),'new file');
   await expect(service.retry(owner,channel)).resolves.toMatchObject({filesRemoved:0,pendingCount:1});
   expect(await fs.readFile(path.join(root,image(110)),'utf8')).toBe('new file');
   expect(data.pending[0].errorMessage).toContain('changed or was replaced');
 });
 it('protects outputs referenced by publication and active queue entries',async()=>{
   const data=fixtures();await prepare(data);const {service,queue,db}=setup(data);
   (data.publications as any[]).push({projectId:uuid(200),renderProjectId:uuid(40),metadata:{}});
   const preview=await service.preview(owner,channel);
   expect(preview.items.some(i=>i.id===uuid(40))).toBe(false);
   const item=preview.items.find(i=>i.id===uuid(10))!;
   queue.requireInactiveEntry.mockRejectedValueOnce(new ConflictException('Queue active'));
   await expect(service.execute(owner,channel,{confirmation:'DELETE FILES',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
   expect(db.$transaction).not.toHaveBeenCalled();
 });
});
