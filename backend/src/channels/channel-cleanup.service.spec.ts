import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ChannelCleanupService } from './channel-cleanup.service';
const stampTime=new Date('2026-12-27T10:00:00Z');
const uuid=(n:number)=>'00000000-0000-4000-8000-'+n.toString().padStart(12,'0');
const row=(n:number,status='DRAFT')=>({id:uuid(n),updatedAt:stampTime,status});
const project=(n:number,extra:object={})=>({...row(n),title:'Test project '+n,scriptId:null,calendarId:null,publication:null,automationRun:null,_count:{workflows:0},episodePlan:null,...extra});
const script=(n:number,extra:object={})=>({...row(n),title:'Draft script '+n,videoProject:null,scenes:[],versions:[],content:{},...extra});
const character=(n:number)=>({...row(n),name:'Draft character '+n,versions:[{id:uuid(n+100),version:1,sheetRevision:0,approved:false}]});
const asset=(n:number,extra:object={})=>({...row(n,'FAILED'),channelId:'channel',scriptId:null,sceneId:null,characterId:null,kind:'SCENE_IMAGE',relativePath:null,metadata:{},...extra});
const job=(n:number,assetId:string,extra:object={})=>({...row(n,'FAILED'),channelId:'channel',scriptId:null,sceneId:null,queueName:'scene-image',queueJobId:'queue-'+n,payload:{assetId},...extra});
const render=(n:number,extra:object={})=>({...row(n,'FAILED'),channelId:'channel',scriptId:uuid(89),title:'Render '+n,workflowManaged:false,timeline:{},renderJobs:[],_count:{outputs:0,qualityChecks:0},...extra});
const plan=(extra:object={})=>({approvedStages:[],references:{},handoffScriptId:null,revision:1,revisions:[],...extra});

function setup(){
 const data={
  channel:{id:'channel',name:'Horror'},
  runs:[{...row(1,'FAILED'),prompt:'Failed ideas',generationState:{selected:[{},{}]},_count:{sources:1}},{...row(2,'FAILED'),prompt:'Automation research',generationState:null,_count:{sources:0}}],
  ideas:[{...row(3,'SUGGESTED'),title:'Unused idea'}],
  calendar:[{...row(4,'CANCELLED'),title:'Cancelled calendar'}],
  projects:[project(5),project(6,{episodePlan:plan()}),project(7,{episodePlan:plan({approvedStages:['story']})}),project(8,{episodePlan:plan({revisions:[{snapshot:{approvedStages:['story'],references:{}}}]})}),project(9,{episodePlan:plan({references:{portrait:'existing.png'}})}),project(10,{_count:{workflows:1},scriptId:uuid(89)}),project(11,{publication:{projectId:uuid(11)}}),project(12,{calendarId:uuid(4)}),project(13,{automationRun:{id:uuid(200)}}),project(14,{scriptId:uuid(24)})],
  scripts:[script(20),script(21),script(22,{scenes:[{id:uuid(31),updatedAt:stampTime}]}),script(23,{videoProject:{id:uuid(10)}}),script(24,{videoProject:{id:uuid(14)}})],
  characters:[character(40),character(41),character(42),character(43)],
  assets:[asset(50),asset(51,{relativePath:'keep.png'}),asset(52,{scriptId:uuid(21)}),asset(53,{sceneId:uuid(31)}),asset(54,{characterId:uuid(41)}),asset(55,{scriptId:uuid(89)}),asset(56,{status:'READY'}),asset(57,{status:'FAILED',metadata:{review:{status:'APPROVED'}}}),asset(58)],
  jobs:[job(60,uuid(50)),job(61,uuid(58),{status:'RUNNING'})],
  renders:[render(70,{scriptId:uuid(90)}),render(71,{scriptId:uuid(90),_count:{outputs:1,qualityChecks:0}}),render(72,{scriptId:uuid(90)}),render(73,{scriptId:uuid(90),workflowManaged:true}),render(74)],
  automation:[{researchRunId:uuid(2)}],
  publications:[{renderProjectId:uuid(72)}],
  plans:[{handoffScriptId:null,content:{},references:{libraryCharacterId:uuid(43)},revisions:[]}],
  scenes:[{id:uuid(31),scriptId:uuid(22),characterIds:[]}],
  approvals:[{id:uuid(100),entityId:uuid(20),entityType:'SCRIPT',status:'PENDING',updatedAt:stampTime},{id:uuid(101),entityId:uuid(42),entityType:'CHARACTER',status:'APPROVED',updatedAt:stampTime}],
 };
 const delegate=(name:keyof typeof data)=>({findMany:jest.fn(async()=>data[name]),count:jest.fn(async()=>0),deleteMany:jest.fn(async()=>({count:1}))});
 const db:any={
  channel:{findFirst:jest.fn(async({where})=>where.ownerId==='owner'&&where.id==='channel'?data.channel:null)},
  researchRun:delegate('runs'),contentIdea:delegate('ideas'),contentCalendar:delegate('calendar'),videoProject:delegate('projects'),
  character:delegate('characters'),mediaAsset:delegate('assets'),mediaJob:delegate('jobs'),renderProject:delegate('renders'),
  automationRun:delegate('automation'),projectPublication:delegate('publications'),episodePlan:delegate('plans'),scriptScene:delegate('scenes'),
  approval:delegate('approvals'),script:{...delegate('scripts'),findMany:jest.fn(async(args)=>args.include?data.scripts:data.scripts.map(s=>({id:s.id,content:s.content,versions:[]})))},
  renderJob:{count:jest.fn(async()=>0)},productionWorkflowStage:{count:jest.fn(async()=>0)},gpuReservation:{count:jest.fn(async()=>0)},
  auditLog:{create:jest.fn(async()=>({id:'audit'}))},
  $transaction:jest.fn(async(fn)=>fn(db)),
 };
 const gpu={status:jest.fn(async()=>({state:'idle'}))};
 const queue={requireInactiveEntry:jest.fn(async()=>undefined)};
 return {service:new ChannelCleanupService(db,gpu as never,queue as never),db,data,gpu,queue};
}

describe('channel cleanup',()=>{
 it('authorizes owner and channel before collecting records',async()=>{
  const {service,db}=setup();
  await expect(service.preview('other','channel')).rejects.toBeInstanceOf(NotFoundException);
  expect(db.researchRun.findMany).not.toHaveBeenCalled();
 });
 it('only previews safe records, protects dependencies, and supplies scoped revision stamps',async()=>{
  const {service,db}=setup();
  const result=await service.preview('owner','channel');
  const ids=result.items.map(i=>i.id);
  expect(ids).toEqual(expect.arrayContaining([1,3,4,5,6,14,20,40,50,52,53,54,70].map(uuid)));
  for(const n of [2,7,8,9,10,11,12,13,21,22,23,24,41,42,43,51,55,56,57,58,71,72,73,74])expect(ids).not.toContain(uuid(n));
  expect(result.items.every(i=>/^[a-f0-9]{64}$/.test(i.stamp))).toBe(true);
  expect(result.items.every(i=>!('jobs' in i)&&!('approvalIds' in i))).toBe(true);
  expect(db.contentIdea.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({ownerId:'owner',channelId:'channel',status:{in:['SUGGESTED','REJECTED','ARCHIVED']},videoProjects:{none:{}},calendarItems:{none:{}}})}));
  expect(db.researchRun.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({status:{in:['FAILED','COMPLETED']},ideas:{none:{}}})}));
  expect(db.character.findMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({status:'DRAFT',versions:{none:{OR:[{approved:true},{assets:{some:{}}}]}}})}));
 });
 it('requires explicit confirmation and rejects duplicate selections',async()=>{
  const {service,db}=setup();
  const item=(await service.preview('owner','channel')).items[0];
  await expect(service.execute('owner','channel',{confirmation:'',selections:[item]})).rejects.toBeInstanceOf(BadRequestException);
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item,item]})).rejects.toBeInstanceOf(BadRequestException);
  expect(db.$transaction).not.toHaveBeenCalled();
 });
 it('rejects stale, protected, or foreign IDs without deleting anything',async()=>{
  const {service,db,data}=setup();
  const item=(await service.preview('owner','channel')).items.find(i=>i.id===uuid(1))!;
  data.runs[0].updatedAt=new Date(stampTime.getTime()+1000);
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[{...item,id:uuid(999)}]})).rejects.toBeInstanceOf(ConflictException);
  expect(db.researchRun.deleteMany).not.toHaveBeenCalled();expect(db.$transaction).not.toHaveBeenCalled();
 });
 it('blocks cleanup when actual jobs or GPU reservations are active',async()=>{
  const {service,db,gpu}=setup();
  const item=(await service.preview('owner','channel')).items[0];
  db.mediaJob.count.mockResolvedValueOnce(1);
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
  gpu.status.mockResolvedValueOnce({state:'uncertain'});
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
  expect(db.$transaction).not.toHaveBeenCalled();
 });
 it('checks BullMQ before deleting failed media or render metadata',async()=>{
  const {service,db,queue}=setup();
  const item=(await service.preview('owner','channel')).items.find(i=>i.id===uuid(50))!;
  queue.requireInactiveEntry.mockRejectedValueOnce(new ConflictException('Queue active'));
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
  expect(db.mediaAsset.deleteMany).not.toHaveBeenCalled();expect(db.$transaction).not.toHaveBeenCalled();
 });
 it('revalidates and deletes only selected rows atomically, with an audit entry',async()=>{
  const {service,db,queue}=setup();
  const selection=(await service.preview('owner','channel')).items.filter(i=>[uuid(20),uuid(50),uuid(1)].includes(i.id));
  const result=await service.execute('owner','channel',{confirmation:'DELETE',selections:selection});
  expect(result).toEqual({deleted:{research:1,scripts:1,media:1},total:3});
  expect(queue.requireInactiveEntry).toHaveBeenCalledWith('scene-image','queue-60');
  expect(db.mediaJob.deleteMany).toHaveBeenCalledWith({where:expect.objectContaining({ownerId:'owner',channelId:'channel',id:uuid(60),status:{in:['FAILED','CANCELLED']}})});
  expect(db.mediaAsset.deleteMany).toHaveBeenCalledWith({where:expect.objectContaining({ownerId:'owner',channelId:'channel',id:uuid(50),relativePath:null})});
  expect(db.approval.deleteMany).toHaveBeenCalledWith({where:{ownerId:'owner',id:{in:[uuid(100)]},status:{not:'APPROVED'}}});
  expect(db.script.deleteMany).toHaveBeenCalledWith({where:expect.objectContaining({id:uuid(20),status:'DRAFT',videoProject:{is:null}})});
  expect(db.contentIdea.deleteMany).not.toHaveBeenCalled();
  expect(db.auditLog.create).toHaveBeenCalledWith({data:expect.objectContaining({userId:'owner',entityId:'channel',action:'CHANNEL_CLEANUP'})});
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:'Serializable',timeout:30000});
 });
 it('refuses to continue when a row changes during transactional deletion',async()=>{
  const {service,db}=setup();
  const item=(await service.preview('owner','channel')).items.find(i=>i.id===uuid(3))!;
  db.contentIdea.deleteMany.mockResolvedValueOnce({count:0});
  await expect(service.execute('owner','channel',{confirmation:'DELETE',selections:[item]})).rejects.toBeInstanceOf(ConflictException);
  expect(db.auditLog.create).not.toHaveBeenCalled();
 });
});
