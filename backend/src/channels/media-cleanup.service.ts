import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { GpuSchedulerService } from '../redis/gpu-scheduler.service';
import { QueueDispatchService } from '../queue/queue-dispatch.service';
import { inspectManagedFile, managedPathTokens, ManagedMediaFile, mediaStorageRoot, storageTokens, unlinkManagedFile } from '../common/managed-media-file';
import { resolveStorageFile } from '../common/storage-path';
import { ExecuteMediaCleanupDto, FILE_CATEGORIES, FileCategory } from './dto/media-cleanup.dto';

const MEDIA_STATUSES=['READY','FAILED','CANCELLED','ARCHIVED'] as const;
const JOB_TERMINAL=['COMPLETED','FAILED','CANCELLED'] as const;
const RENDER_STATUSES=['READY','FAILED','CANCELLED'] as const;
const hasStatus=(allowed:readonly string[],status:string)=>allowed.includes(status);
const approved=(metadata:unknown)=>JSON.stringify(metadata)?.includes('"APPROVED"')??false;
const assetId=(payload:Prisma.JsonValue)=>payload&&typeof payload==='object'&&!Array.isArray(payload)&&typeof payload.assetId==='string'?payload.assetId:null;
const selectionKey=(v:{category:FileCategory;id:string})=>v.category+':'+v.id;
type JobRef={id:string;queueName:string;queueJobId:string;updatedAt:Date};
type Candidate={
  category:FileCategory;id:string;title:string;status:string;detail:string;stamp:string;
  files:ManagedMediaFile[];byteSize:number;tokens:string[];jobs:JobRef[];
  updatedAt:Date;relativePath?:string;versionId?:string;sheetRevision?:number;
};
type DraftCandidate=Omit<Candidate,'files'|'byteSize'|'stamp'|'tokens'> & {paths:string[];tokens:string[];exclude:string[];extra:unknown};

export class MediaReferenceIndex {
  private readonly references=new Map<string,Set<string>>();
  add(source:string,value:unknown){
    for(const token of storageTokens(value)){
      const locations=this.references.get(token)??new Set<string>();
      locations.add(source);this.references.set(token,locations);
    }
  }
  referenced(tokens:string[],excluded:readonly string[]=[]){
    const skip=new Set(excluded);
    return tokens.some(token=>[...(this.references.get(token.toLowerCase())??[])].some(source=>!skip.has(source)));
  }
}

@Injectable()
export class MediaCleanupService {
  constructor(private readonly prisma:PrismaService,private readonly gpu:GpuSchedulerService,private readonly dispatcher:QueueDispatchService){}

  private async channel(db:Prisma.TransactionClient,ownerId:string,channelId:string){
    const channel=await db.channel.findFirst({where:{id:channelId,ownerId},select:{id:true,name:true}});
    if(!channel)throw new NotFoundException('Channel not found');
    return channel;
  }

  // Files are stored in shared namespaces, so activity checks intentionally span all channels.
  private async activity(db:Prisma.TransactionClient){
    const [media,render,publication,workflow,automation,reservation]=await Promise.all([
      db.mediaJob.count({where:{status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.renderJob.count({where:{status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.projectPublication.count({where:{status:{in:['QUEUED','UPLOADING']}}}),
      db.productionWorkflowStage.count({where:{workflow:{status:{in:['ACTIVE','WAITING_RENDER']}},status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.automationRun.count({where:{status:{in:['PREPARING','PUBLISHING']}}}),
      db.gpuReservation.count(),
    ]);
    return [
      ...(media||render?['Media or render jobs are queued/running.']:[]),
      ...(publication?['A publication is queued or uploading.']:[]),
      ...(workflow||automation?['Production or automation is active.']:[]),
      ...(reservation?['A GPU reservation exists; verify provider state in Models & Providers.']:[]),
    ];
  }
  private async gpuBlock(){
    try{return (await this.gpu.status()).state==='idle'?[]:['GPU scheduler is not idle.']}
    catch{return ['GPU scheduler could not be checked.']}
  }
  private async ensureIdle(db:Prisma.TransactionClient,checkGpu=true){
    const blocks=[...await this.activity(db),...(checkGpu?await this.gpuBlock():[])];
    if(blocks.length)throw new ConflictException(blocks.join(' ')+' Wait for work to finish and refresh.');
  }

  private async snapshot(db:Prisma.TransactionClient){
    const [media,jobs,characters,renders,dispatches,plans,scripts,scenes,versions,workflow,publications,branding,settings,protectedProjects,approvals]=await Promise.all([
      db.mediaAsset.findMany({select:{id:true,ownerId:true,channelId:true,scriptId:true,sceneId:true,characterId:true,kind:true,status:true,relativePath:true,metadata:true,updatedAt:true}}),
      db.mediaJob.findMany({select:{id:true,ownerId:true,channelId:true,queueName:true,queueJobId:true,status:true,updatedAt:true,payload:true}}),
      db.characterAsset.findMany({select:{id:true,kind:true,relativePath:true,metadata:true,createdAt:true,characterVersion:{select:{id:true,version:true,approved:true,sheetRevision:true,character:{select:{id:true,ownerId:true,channelId:true,name:true}}}}}}),
      db.renderProject.findMany({select:{id:true,ownerId:true,channelId:true,scriptId:true,title:true,status:true,workflowManaged:true,updatedAt:true,timeline:true,outputs:{select:{id:true,relativePath:true,metadata:true},orderBy:{id:'asc'}},renderJobs:{select:{id:true,status:true,queueJobId:true,updatedAt:true},orderBy:{id:'asc'}},qualityChecks:{select:{id:true,details:true}}}}),
      db.queueDispatch.findMany({select:{id:true,mediaJobId:true,renderJobId:true,payload:true}}),
      db.episodePlan.findMany({select:{projectId:true,brief:true,content:true,references:true,revisions:{select:{revision:true,snapshot:true}}}}),
      db.script.findMany({select:{id:true,content:true,versions:{select:{id:true,content:true}}}}),
      db.scriptScene.findMany({select:{id:true,scriptId:true,dialogues:true,soundEffects:true,visualDescription:true,imagePrompt:true,continuityNotes:true}}),
      db.characterVersion.findMany({select:{id:true,characterId:true,approved:true,profile:true,voiceProfile:true,expressions:true,poses:true}}),
      db.productionWorkflowStage.findMany({select:{id:true,input:true,output:true}}),
      db.projectPublication.findMany({select:{projectId:true,renderProjectId:true,metadata:true}}),
      db.channelBranding.findMany({select:{id:true,logoUrl:true,bannerUrl:true,brandIdentity:true}}),
      db.channelSettings.findMany({select:{id:true,seoPreferences:true,aiPromptConfig:true}}),
      db.videoProject.findMany({where:{OR:[{publication:{isNot:null}},{automationRun:{isNot:null}},{workflows:{some:{status:{in:['ACTIVE','WAITING_APPROVAL','WAITING_MANUAL','WAITING_RENDER']}}}}]},select:{scriptId:true}}),
      db.approval.findMany({where:{entityType:'CHARACTER',status:'APPROVED'},select:{entityId:true,version:true}}),
    ]);
    const references=new MediaReferenceIndex();
    for(const item of media)references.add('media:'+item.id,[item.relativePath,item.metadata]);
    for(const job of jobs)references.add('job:'+job.id,job.payload);
    for(const item of characters)references.add('character:'+item.id,[item.relativePath,item.metadata]);
    for(const render of renders){
      references.add('render:'+render.id,render.timeline);
      for(const output of render.outputs)references.add('output:'+output.id,[output.relativePath,output.metadata]);
      for(const check of render.qualityChecks)references.add('quality:'+check.id,check.details);
    }
    for(const row of dispatches)references.add('dispatch:'+row.id,row.payload);
    for(const plan of plans)references.add('episode:'+plan.projectId,[plan.brief,plan.content,plan.references,plan.revisions.map(r=>r.snapshot)]);
    for(const script of scripts)references.add('script:'+script.id,[script.content,script.versions.map(v=>v.content)]);
    for(const scene of scenes)references.add('scene:'+scene.id,[scene.dialogues,scene.soundEffects,scene.visualDescription,scene.imagePrompt,scene.continuityNotes]);
    for(const v of versions)references.add('version:'+v.id,[v.profile,v.voiceProfile,v.expressions,v.poses]);
    for(const stage of workflow)references.add('workflow:'+stage.id,[stage.input,stage.output]);
    for(const publication of publications)references.add('publication:'+publication.projectId,[publication.renderProjectId,publication.metadata]);
    for(const brand of branding)references.add('brand:'+brand.id,[brand.logoUrl,brand.bannerUrl,brand.brandIdentity]);
    for(const setting of settings)references.add('settings:'+setting.id,[setting.seoPreferences,setting.aiPromptConfig]);
    // A legacy database path may alias a file via a symlink. Index resolved paths too,
    // so even an alias with a different filename cannot hide another registered reference.
    const directPaths=[
      ...media.filter(a=>a.relativePath).map(a=>({source:'media:'+a.id,path:a.relativePath!})),
      ...characters.map(a=>({source:'character:'+a.id,path:a.relativePath})),
      ...renders.flatMap(r=>r.outputs.map(a=>({source:'output:'+a.id,path:a.relativePath}))),
    ];
    for(let i=0;i<directPaths.length;i+=16)await Promise.all(directPaths.slice(i,i+16).map(async row=>{
      try{references.add(row.source,await resolveStorageFile(mediaStorageRoot(),row.path))}catch{/* missing or invalid aliases are not usable inputs */}
    }));
    return {media,jobs,characters,renders,dispatches,scenes,versions,protectedProjects,approvals,references};
  }

  private async collect(db:Prisma.TransactionClient,ownerId:string,channelId:string):Promise<Candidate[]>{
    const data=await this.snapshot(db);
    const protectedScripts=new Set(data.protectedProjects.map(p=>p.scriptId).filter(Boolean));
    const sceneScripts=new Map(data.scenes.map(s=>[s.id,s.scriptId]));
    const approvedCharacters=new Set(data.versions.filter(v=>v.approved).map(v=>v.characterId));
    const approvedVersions=new Set(data.approvals.map(a=>a.entityId+':'+a.version));
    const sameScope=(v:{ownerId:string;channelId:string})=>v.ownerId===ownerId&&v.channelId===channelId;
    const jobsByAsset=new Map<string,typeof data.jobs>();
    for(const job of data.jobs){const id=assetId(job.payload);if(id){const list=jobsByAsset.get(id)??[];list.push(job);jobsByAsset.set(id,list)}}
    const dispatchKeys=(jobs:JobRef[],kind:'media'|'render')=>{
      const ids=new Set(jobs.map(j=>j.id));
      return data.dispatches.filter(d=>ids.has((kind==='media'?d.mediaJobId:d.renderJobId)??'')).map(d=>'dispatch:'+d.id);
    };
    const draft:DraftCandidate[]=[];
    for(const item of data.media){
      if(!sameScope(item)||!item.relativePath||!hasStatus(MEDIA_STATUSES,item.status)||approved(item.metadata)||protectedScripts.has(item.scriptId)||protectedScripts.has(sceneScripts.get(item.sceneId??'')??'')||approvedCharacters.has(item.characterId??''))continue;
      if(!item.relativePath.startsWith('channels/shared/')&&!item.relativePath.startsWith('generated/')&&!item.relativePath.startsWith('imports/'+ownerId+'/'+channelId+'/'))continue;
      const linked=jobsByAsset.get(item.id)??[];
      if(linked.some(j=>!sameScope(j)||!hasStatus(JOB_TERMINAL,j.status)))continue;
      const jobs=linked.map(({id,queueName,queueJobId,updatedAt})=>({id,queueName,queueJobId,updatedAt})).sort((a,b)=>a.id.localeCompare(b.id));
      draft.push({category:'scene-media',id:item.id,title:item.kind.replace(/_/g,' '),status:item.status,detail:'Unapproved or failed media; removes the media record, file and its terminal jobs.',paths:[item.relativePath],relativePath:item.relativePath,updatedAt:item.updatedAt,jobs,tokens:[item.id,...jobs.flatMap(j=>[j.id,...storageTokens(j.queueJobId)])],exclude:['media:'+item.id,...jobs.map(j=>'job:'+j.id),...dispatchKeys(jobs,'media')],extra:[item.status,item.metadata,item.scriptId,item.sceneId,item.characterId]});
    }
    for(const item of data.characters){
      const version=item.characterVersion,character=version.character;
      if(!sameScope(character)||version.approved||approvedVersions.has(character.id+':'+version.version)||approved(item.metadata))continue;
      if(!item.relativePath.startsWith('character-sheets/'+version.id+'/')&&!item.relativePath.startsWith('channels/shared/images/'))continue;
      draft.push({category:'character-images',id:item.id,title:character.name+' · '+item.kind,status:item.kind.startsWith('archived:')?'ARCHIVED':'DRAFT',detail:'Unapproved character image or sheet; character profile and other images remain.',paths:[item.relativePath],relativePath:item.relativePath,updatedAt:item.createdAt,versionId:version.id,sheetRevision:version.sheetRevision,jobs:[],tokens:[item.id],exclude:['character:'+item.id],extra:[item.kind,item.metadata,version.id,version.sheetRevision]});
    }
    for(const render of data.renders){
      if(!sameScope(render)||render.workflowManaged||!hasStatus(RENDER_STATUSES,render.status)||!render.outputs.length||protectedScripts.has(render.scriptId)||render.renderJobs.some(j=>!hasStatus(JOB_TERMINAL,j.status)))continue;
      if(render.outputs.some(o=>!render.renderJobs.some(j=>o.relativePath.startsWith('projects/'+render.id+'/renders/'+j.id+'/output/'))))continue;
      const jobs=render.renderJobs.map(j=>({id:j.id,queueName:'video-render',queueJobId:j.queueJobId,updatedAt:j.updatedAt}));
      draft.push({category:'render-outputs',id:render.id,title:render.title,status:render.status,detail:'Standalone unpublished render; removes all its outputs, terminal jobs and quality checks.',paths:render.outputs.map(o=>o.relativePath),updatedAt:render.updatedAt,jobs,tokens:[render.id,...render.outputs.map(o=>o.id),...jobs.flatMap(j=>[j.id,...storageTokens(j.queueJobId)])],exclude:['render:'+render.id,...render.outputs.map(o=>'output:'+o.id),...render.qualityChecks.map(q=>'quality:'+q.id),...dispatchKeys(jobs,'render')],extra:[render.status,render.outputs,render.qualityChecks.map(q=>q.id).sort()]});
    }
    const candidates:Candidate[]=[];
    for(let start=0;start<draft.length;start+=8){
      const inspected=await Promise.all(draft.slice(start,start+8).map(async item=>{
        try{
          const tokens=[...new Set([...item.tokens,...item.paths.flatMap(managedPathTokens)])].sort();
          if(data.references.referenced(tokens,item.exclude)||new Set(item.paths).size!==item.paths.length)return null;
          const files=await Promise.all(item.paths.map(p=>inspectManagedFile(mediaStorageRoot(),p)));
          const {paths,exclude,extra,...row}=item;
          const stamp=createHash('sha256').update(JSON.stringify([item.category,item.id,item.updatedAt,extra,item.jobs,files,tokens])).digest('hex');
          return {...row,files,tokens,byteSize:files.reduce((n,f)=>n+f.byteSize,0),stamp};
        }catch{return null} // unsafe/missing volume or inaccessible files are never offered for deletion
      }));
      for(const item of inspected)if(item)candidates.push(item);
    }
    return candidates.sort((a,b)=>b.updatedAt.getTime()-a.updatedAt.getTime()||selectionKey(a).localeCompare(selectionKey(b)));
  }

  private async selection(db:Prisma.TransactionClient,ownerId:string,channelId:string,dto:ExecuteMediaCleanupDto){
    const candidates=new Map((await this.collect(db,ownerId,channelId)).map(c=>[selectionKey(c),c]));
    return dto.selections.map(s=>{
      const item=candidates.get(selectionKey(s));
      if(!item||item.stamp!==s.stamp)throw new ConflictException('A selected asset changed, is referenced, or is no longer eligible. Refresh the preview; nothing was deleted.');
      return item;
    });
  }

  async preview(ownerId:string,channelId:string){
    const channel=await this.channel(this.prisma,ownerId,channelId);
    const [candidates,activity,gpu,pending]=await Promise.all([
      this.collect(this.prisma,ownerId,channelId),this.activity(this.prisma),this.gpuBlock(),
      this.prisma.mediaCleanupFile.findMany({where:{ownerId,channelId,removedAt:null},orderBy:{createdAt:'asc'},take:200,select:{id:true,relativePath:true,byteSize:true,errorMessage:true}}),
    ]);
    const pendingCount=await this.prisma.mediaCleanupFile.count({where:{ownerId,channelId,removedAt:null}});
    return {
      channel,counts:Object.fromEntries(FILE_CATEGORIES.map(c=>[c,candidates.filter(i=>i.category===c).length])),
      eligibleBytes:candidates.reduce((n,c)=>n+c.byteSize,0),items:FILE_CATEGORIES.flatMap(c=>candidates.filter(i=>i.category===c).slice(0,250).map(({jobs,tokens,versionId,sheetRevision,...item})=>item)),
      blockers:[...activity,...gpu],pending,pendingCount,limit:50,previewLimitPerCategory:250,
    };
  }

  async execute(ownerId:string,channelId:string,dto:ExecuteMediaCleanupDto){
    if(dto.confirmation!=='DELETE FILES'||!Array.isArray(dto.selections)||!dto.selections.length||dto.selections.length>50||new Set(dto.selections.map(selectionKey)).size!==dto.selections.length)
      throw new BadRequestException('Select 1–50 distinct assets and confirm DELETE FILES.');
    await this.channel(this.prisma,ownerId,channelId);
    await this.ensureIdle(this.prisma);
    const before=await this.selection(this.prisma,ownerId,channelId,dto);
    for(const item of before)for(const job of item.jobs)await this.dispatcher.requireInactiveEntry(job.queueName,job.queueJobId);
    const committed=await this.prisma.$transaction(async tx=>{
      await this.channel(tx,ownerId,channelId);
      await this.ensureIdle(tx,false);
      const selected=await this.selection(tx,ownerId,channelId,dto);
      const scope={ownerId,channelId},journalIds:string[]=[],fencedVersions=new Set<string>();
      for(const item of selected){
        let removed:{count:number};
        if(item.category==='scene-media'){
          for(const job of item.jobs){
            const deleted=await tx.mediaJob.deleteMany({where:{...scope,id:job.id,updatedAt:job.updatedAt,status:{in:[...JOB_TERMINAL]}}});
            if(deleted.count!==1)throw new ConflictException('Media job changed. Refresh cleanup preview.');
          }
          removed=await tx.mediaAsset.deleteMany({where:{...scope,id:item.id,updatedAt:item.updatedAt,relativePath:item.relativePath,status:{in:[...MEDIA_STATUSES]}}});
        }else if(item.category==='character-images'){
          if(!item.versionId||item.sheetRevision===undefined)throw new ConflictException('Character version unavailable.');
          if(!fencedVersions.has(item.versionId)){
            const locked=await tx.characterVersion.updateMany({where:{id:item.versionId,approved:false,sheetRevision:item.sheetRevision,character:scope},data:{sheetRevision:{increment:1}}});
            if(locked.count!==1)throw new ConflictException('Character sheet changed. Refresh cleanup preview.');
            fencedVersions.add(item.versionId);
          }
          removed=await tx.characterAsset.deleteMany({where:{id:item.id,characterVersionId:item.versionId,relativePath:item.relativePath,characterVersion:{approved:false,character:scope}}});
        }else{
          removed=await tx.renderProject.deleteMany({where:{...scope,id:item.id,updatedAt:item.updatedAt,workflowManaged:false,status:{in:[...RENDER_STATUSES]},renderJobs:{every:{status:{in:[...JOB_TERMINAL]}}}}});
        }
        if(removed.count!==1)throw new ConflictException('Selected record changed. Refresh cleanup preview.');
        for(const file of item.files){
          const pending=await tx.mediaCleanupFile.create({data:{...scope,...file,referenceTokens:item.tokens},select:{id:true}});
          journalIds.push(pending.id);
        }
      }
      await tx.auditLog.create({data:{userId:ownerId,action:'MEDIA_CLEANUP',entityType:'channel',entityId:channelId,metadata:{records:selected.map(({category,id})=>({category,id})),files:journalIds.length}}});
      return {records:selected.length,journalIds};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:120_000});
    // Never unlink before the database transaction commits. A crash or failed unlink leaves a durable pending entry.
    try{
      return {recordsDeleted:committed.records,...await this.drain(ownerId,channelId,committed.journalIds)};
    }catch{
      return {recordsDeleted:committed.records,filesRemoved:0,filesAlreadyMissing:0,bytesFreed:0,pendingCount:await this.prisma.mediaCleanupFile.count({where:{ownerId,channelId,removedAt:null}}),warning:'Records were removed, but file removal could not finish. Retry pending files.'};
    }
  }

  async retry(ownerId:string,channelId:string){
    await this.channel(this.prisma,ownerId,channelId);
    return this.drain(ownerId,channelId);
  }

  private async drain(ownerId:string,channelId:string,ids?:string[]){
    const scope={ownerId,channelId};
    await this.ensureIdle(this.prisma);
    const result=await this.prisma.$transaction(async tx=>{
      await this.channel(tx,ownerId,channelId);
      await this.ensureIdle(tx,false);
      const pending=await tx.mediaCleanupFile.findMany({where:{...scope,removedAt:null,...(ids?{id:{in:ids}}:{})},orderBy:{createdAt:'asc'},take:200});
      const {references}=await this.snapshot(tx);
      let filesRemoved=0,filesAlreadyMissing=0,bytesFreed=0;
      for(const item of pending){
        try{
          if(references.referenced(item.referenceTokens)||references.referenced(managedPathTokens(item.relativePath)))throw new Error('File or source ID is referenced by another record; retained.');
          const released=await unlinkManagedFile(mediaStorageRoot(),item);
          await tx.mediaCleanupFile.updateMany({where:{...scope,id:item.id,removedAt:null},data:{removedAt:new Date(),errorMessage:null}});
          if(released.removed){filesRemoved++;bytesFreed+=released.bytesFreed}else filesAlreadyMissing++;
        }catch(error){
          await tx.mediaCleanupFile.updateMany({where:{...scope,id:item.id,removedAt:null},data:{errorMessage:(error instanceof Error?error.message:String(error)).slice(0,400)}});
        }
      }
      return {filesRemoved,filesAlreadyMissing,bytesFreed};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:120_000});
    return {...result,pendingCount:await this.prisma.mediaCleanupFile.count({where:{...scope,removedAt:null}})};
  }
}
