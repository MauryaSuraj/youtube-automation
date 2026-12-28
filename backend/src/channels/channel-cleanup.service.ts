import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { GpuSchedulerService } from '../redis/gpu-scheduler.service';
import { QueueDispatchService } from '../queue/queue-dispatch.service';
import { CleanupCategory, CLEANUP_CATEGORIES, ExecuteCleanupDto } from './dto/cleanup.dto';

const MAX_PREVIEW_PER_CATEGORY=250;
const TERMINAL=['FAILED','CANCELLED'] as const;
const terminal=(s:string)=>TERMINAL.some(x=>x===s);
const hasContent=(v:Prisma.JsonValue|null|undefined)=>v!==undefined&&v!==null&&JSON.stringify(v)!=='{}'&&JSON.stringify(v)!=='[]';
const jsonIds=(values:unknown[])=>{
  const ids=new Set<string>();
  for(const value of values)for(const id of JSON.stringify(value)?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)??[])ids.add(id.toLowerCase());
  return ids;
};
const payloadAsset=(value:Prisma.JsonValue)=>value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.assetId==='string'?value.assetId:undefined;
const key=(x:{category:CleanupCategory;id:string})=>x.category+':'+x.id;
type QueueRef={id:string;queueName:string;queueJobId:string;updatedAt:Date};
type Candidate={category:CleanupCategory;id:string;title:string;status:string;detail:string;updatedAt:Date;stamp:string;approvalIds:string[];jobs:QueueRef[]};
type PublicCandidate=Omit<Candidate,'approvalIds'|'jobs'>;

@Injectable()
export class ChannelCleanupService {
  constructor(private readonly prisma:PrismaService,private readonly gpu:GpuSchedulerService,private readonly dispatcher:QueueDispatchService){}

  private async channel(db:Prisma.TransactionClient,ownerId:string,channelId:string){
    const channel=await db.channel.findFirst({where:{id:channelId,ownerId},select:{id:true,name:true}});
    if(!channel)throw new NotFoundException('Channel not found');
    return channel;
  }

  private async blockers(db:Prisma.TransactionClient,ownerId:string,channelId:string){
    const scope={ownerId,channelId};
    const [research,media,render,automation,workflow,reservation]=await Promise.all([
      db.researchRun.count({where:{...scope,status:'RUNNING'}}),
      db.mediaJob.count({where:{...scope,status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.renderJob.count({where:{project:scope,status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.automationRun.count({where:{channelId,status:{in:['PREPARING','PUBLISHING']}}}),
      db.productionWorkflowStage.count({where:{workflow:{project:scope,status:{in:['ACTIVE','WAITING_RENDER']}},status:{in:['QUEUE_PENDING','RUNNING']}}}),
      db.gpuReservation.count(),
    ]);
    return [
      ...(research?['Research is running in this channel.']:[]),
      ...(media?['Media jobs are queued or running in this channel.']:[]),
      ...(render?['Render jobs are queued or running in this channel.']:[]),
      ...(automation?['Automation is preparing or publishing in this channel.']:[]),
      ...(workflow?['Production workflow stages are queued or running in this channel.']:[]),
      ...(reservation?['A GPU reservation exists. Wait or check Models & Providers; cleanup never clears locks.']:[]),
    ];
  }

  private async gpuBlocker(){
    try{
      const status=await this.gpu.status();
      return status.state==='idle'?[]:['GPU scheduler is not idle. Check Models & Providers before cleanup.'];
    }catch{
      return ['GPU scheduler could not be checked. Cleanup is disabled until it is available.'];
    }
  }

  async preview(ownerId:string,channelId:string){
    const channel=await this.channel(this.prisma,ownerId,channelId);
    const [candidates,blockers,gpu]=await Promise.all([
      this.collect(this.prisma,ownerId,channelId),this.blockers(this.prisma,ownerId,channelId),this.gpuBlocker(),
    ]);
    const counts=Object.fromEntries(CLEANUP_CATEGORIES.map(category=>[category,candidates.filter(c=>c.category===category).length]));
    const items:PublicCandidate[]=CLEANUP_CATEGORIES.flatMap(category=>candidates.filter(c=>c.category===category).slice(0,MAX_PREVIEW_PER_CATEGORY).map(({approvalIds,jobs,...item})=>item));
    return {channel,counts,items,blockers:[...blockers,...gpu],limit:100,previewLimitPerCategory:MAX_PREVIEW_PER_CATEGORY};
  }

  async execute(ownerId:string,channelId:string,dto:ExecuteCleanupDto){
    if(dto.confirmation!=='DELETE'||!Array.isArray(dto.selections)||!dto.selections.length||dto.selections.length>100||new Set(dto.selections.map(key)).size!==dto.selections.length)
      throw new BadRequestException('Select 1–100 distinct records and confirm DELETE.');
    await this.channel(this.prisma,ownerId,channelId);
    const before=await this.currentSelection(this.prisma,ownerId,channelId,dto);
    const blocked=[...await this.blockers(this.prisma,ownerId,channelId),...await this.gpuBlocker()];
    if(blocked.length)throw new ConflictException(blocked.join(' '));
    // A terminal database status alone is not sufficient to delete a queued job.
    for(const item of before)for(const job of item.jobs)await this.dispatcher.requireInactiveEntry(job.queueName,job.queueJobId);
    try{
      return await this.prisma.$transaction(async tx=>{
        await this.channel(tx,ownerId,channelId);
        const active=await this.blockers(tx,ownerId,channelId);
        if(active.length)throw new ConflictException(active.join(' '));
        const selected=await this.currentSelection(tx,ownerId,channelId,dto);
        const scope={ownerId,channelId};
        const deleted:Partial<Record<CleanupCategory,number>>={};
        for(const item of selected){
          const where={...scope,id:item.id,updatedAt:item.updatedAt};
          if(item.approvalIds.length){
            const approvals=await tx.approval.deleteMany({where:{ownerId,id:{in:item.approvalIds},status:{not:'APPROVED'}}});
            if(approvals.count!==item.approvalIds.length)throw new ConflictException('An approval changed. Refresh cleanup preview.');
          }
          let result:{count:number};
          switch(item.category){
            case 'research': result=await tx.researchRun.deleteMany({where:{...where,status:{in:['FAILED','COMPLETED']},ideas:{none:{}}}});break;
            case 'ideas': result=await tx.contentIdea.deleteMany({where:{...where,status:{in:['SUGGESTED','REJECTED','ARCHIVED']},videoProjects:{none:{}},calendarItems:{none:{}}}});break;
            case 'calendar': result=await tx.contentCalendar.deleteMany({where:{...where,status:'CANCELLED',videoProject:{is:null}}});break;
            case 'projects': result=await tx.videoProject.deleteMany({where:{...where,calendarId:null,publication:{is:null},automationRun:{is:null},workflows:{none:{}},OR:[{episodeImport:{is:null}},{episodeImport:{is:{status:{in:['PAUSED','FAILED']}}}}]}});break;
            case 'scripts': result=await tx.script.deleteMany({where:{...where,status:'DRAFT',videoProject:{is:null}}});break;
            case 'characters': result=await tx.character.deleteMany({where:{...where,status:'DRAFT',versions:{none:{OR:[{approved:true},{assets:{some:{}}}]}}}});break;
            case 'media': {
              for(const job of item.jobs){
                const removed=await tx.mediaJob.deleteMany({where:{...scope,id:job.id,updatedAt:job.updatedAt,status:{in:[...TERMINAL]}}});
                if(removed.count!==1)throw new ConflictException('A media job changed. Refresh cleanup preview.');
              }
              result=await tx.mediaAsset.deleteMany({where:{...where,status:{in:[...TERMINAL]},relativePath:null}});break;
            }
            case 'renders': result=await tx.renderProject.deleteMany({where:{...where,status:{in:[...TERMINAL]},workflowManaged:false,outputs:{none:{}},renderJobs:{every:{status:{in:[...TERMINAL]}}}}});break;
          }
          if(result.count!==1)throw new ConflictException('A selected record changed. Nothing was removed; refresh cleanup preview.');
          deleted[item.category]=(deleted[item.category]??0)+1;
        }
        await tx.auditLog.create({data:{userId:ownerId,action:'CHANNEL_CLEANUP',entityType:'channel',entityId:channelId,metadata:{deleted,records:selected.map(({category,id})=>({category,id}))}}});
        return {deleted,total:selected.length};
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:30_000});
    }catch(error){
      if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2034','P2003','P2025'].includes(error.code))throw new ConflictException('Data changed during cleanup. Nothing was removed; refresh and try again.');
      throw error;
    }
  }

  private async currentSelection(db:Prisma.TransactionClient,ownerId:string,channelId:string,dto:ExecuteCleanupDto){
    const available=new Map((await this.collect(db,ownerId,channelId)).map(item=>[key(item),item]));
    return dto.selections.map(s=>{
      const found=available.get(key(s));
      if(!found||found.stamp!==s.stamp)throw new ConflictException('A selected record is protected, changed, or no longer exists. Nothing was removed; refresh cleanup preview.');
      return found;
    });
  }

  private async collect(db:Prisma.TransactionClient,ownerId:string,channelId:string):Promise<Candidate[]>{
    const scope={ownerId,channelId};
    const [runs,ideas,calendar,projects,scripts,characters,assets,jobs,renders,automation,publications,plans,scriptRefs,scenes]=await Promise.all([
      db.researchRun.findMany({where:{...scope,status:{in:['FAILED','COMPLETED']},ideas:{none:{}}},select:{id:true,prompt:true,status:true,updatedAt:true,generationState:true,_count:{select:{sources:true}}}}),
      db.contentIdea.findMany({where:{...scope,status:{in:['SUGGESTED','REJECTED','ARCHIVED']},videoProjects:{none:{}},calendarItems:{none:{}}},select:{id:true,title:true,status:true,updatedAt:true}}),
      db.contentCalendar.findMany({where:{...scope,status:'CANCELLED',videoProject:{is:null}},select:{id:true,title:true,status:true,updatedAt:true}}),
      db.videoProject.findMany({where:scope,select:{id:true,title:true,updatedAt:true,scriptId:true,calendarId:true,publication:{select:{projectId:true}},automationRun:{select:{id:true}},_count:{select:{workflows:true}},episodeImport:{select:{status:true,updatedAt:true}},episodePlan:{select:{approvedStages:true,references:true,handoffScriptId:true,revision:true,revisions:{select:{snapshot:true}}}}}}),
      db.script.findMany({where:{...scope,status:'DRAFT'},include:{videoProject:{select:{id:true}},scenes:{select:{id:true,updatedAt:true},orderBy:{id:'asc'}},versions:{select:{id:true},orderBy:{id:'asc'}}}}),
      db.character.findMany({where:{...scope,status:'DRAFT',versions:{none:{OR:[{approved:true},{assets:{some:{}}}]}}},include:{versions:{select:{id:true,version:true,sheetRevision:true,approved:true},orderBy:{id:'asc'}}}}),
      db.mediaAsset.findMany({where:{ownerId},select:{id:true,channelId:true,scriptId:true,sceneId:true,characterId:true,kind:true,status:true,relativePath:true,updatedAt:true,metadata:true}}),
      db.mediaJob.findMany({where:{ownerId},select:{id:true,channelId:true,scriptId:true,sceneId:true,status:true,queueName:true,queueJobId:true,updatedAt:true,payload:true}}),
      db.renderProject.findMany({where:{ownerId},select:{id:true,channelId:true,scriptId:true,title:true,status:true,updatedAt:true,workflowManaged:true,timeline:true,renderJobs:{select:{id:true,status:true,queueJobId:true,updatedAt:true},orderBy:{id:'asc'}},_count:{select:{outputs:true,qualityChecks:true}}}}),
      db.automationRun.findMany({where:{channel:{ownerId}},select:{researchRunId:true}}),
      db.projectPublication.findMany({where:{project:{ownerId}},select:{renderProjectId:true}}),
      db.episodePlan.findMany({where:{project:{ownerId}},select:{handoffScriptId:true,content:true,references:true,revisions:{select:{snapshot:true}}}}),
      db.script.findMany({where:{ownerId},select:{id:true,content:true,versions:{select:{content:true}}}}),
      db.scriptScene.findMany({where:{ownerId},select:{id:true,scriptId:true,characterIds:true}}),
    ]);
    const reviewIds=[...scripts.flatMap(s=>[s.id,...s.scenes.map(c=>c.id)]),...characters.map(c=>c.id)];
    const approvals=reviewIds.length?await db.approval.findMany({where:{ownerId,entityId:{in:reviewIds}},select:{id:true,entityId:true,entityType:true,status:true,updatedAt:true},orderBy:{id:'asc'}}):[];
    const reviews=(ids:string[],types:string[])=>approvals.filter(a=>ids.includes(a.entityId)&&types.includes(a.entityType));
    const managedScripts=new Set(projects.filter(p=>p.scriptId&&(p._count.workflows||p.publication||p.automationRun)).map(p=>p.scriptId));
    const referencedRuns=new Set(automation.map(a=>a.researchRunId));
    const referencedRenders=new Set(publications.map(p=>p.renderProjectId));
    const linkedScripts=new Set([...assets.map(a=>a.scriptId),...jobs.map(j=>j.scriptId),...renders.map(r=>r.scriptId),...plans.map(p=>p.handoffScriptId)]);
    const linkedScenes=new Set([...assets.map(a=>a.sceneId),...jobs.map(j=>j.sceneId)]);
    const sceneScripts=new Map(scenes.map(s=>[s.id,s.scriptId]));
    const linkedCharacters=new Set([...assets.map(a=>a.characterId),...scenes.flatMap(s=>s.characterIds)]);
    const structuredRefs=jsonIds([...plans.flatMap(p=>[p.content,p.references,...p.revisions.map(r=>r.snapshot)]),...scriptRefs.flatMap(s=>[s.content,...s.versions.map(v=>v.content)]),...renders.map(r=>r.timeline),...assets.map(a=>a.metadata)]);
    const jobsByAsset=new Map<string,typeof jobs>();
    const allJobRefs=new Set<string>(),indirectJobRefs=new Set<string>();
    for(const job of jobs){
      const assetId=payloadAsset(job.payload);
      if(assetId){const list=jobsByAsset.get(assetId)??[];list.push(job);jobsByAsset.set(assetId,list);}
      for(const ref of jsonIds([job.payload])){allJobRefs.add(ref);if(ref!==assetId)indirectJobRefs.add(ref);}
    }
    const result:Candidate[]=[];
    const add=(category:CleanupCategory,row:{id:string;updatedAt:Date;status?:string},title:string,detail:string,extra:unknown=[],approvalIds:string[]=[],jobRows:QueueRef[]=[])=>{
      const stamp=createHash('sha256').update(JSON.stringify([category,row.id,row.updatedAt,extra,approvalIds,jobRows])).digest('hex');
      result.push({category,id:row.id,title:title.slice(0,200),status:row.status??'DRAFT',detail,updatedAt:row.updatedAt,stamp,approvalIds,jobs:jobRows});
    };
    for(const run of runs)if(!referencedRuns.has(run.id)){
      const state=run.generationState;
      const saved=state&&typeof state==='object'&&!Array.isArray(state)&&Array.isArray(state.selected)?state.selected.length:0;
      add('research',run,run.prompt||'Untitled research',saved?`Failed research checkpoint: ${saved} saved concepts will be lost; resume first if you want them.`:`Empty research run; removes ${run._count.sources} source records.`,[run.status,run._count.sources,saved]);
    }
    for(const idea of ideas)add('ideas',idea,idea.title,'Unused, unapproved idea; removes its score and keyword records.',idea.status);
    for(const entry of calendar)add('calendar',entry,entry.title,'Cancelled calendar entry with no video project.');
    const safeScript=(s:typeof scripts[number])=>!linkedScripts.has(s.id)&&!structuredRefs.has(s.id)&&!s.scenes.some(scene=>linkedScenes.has(scene.id))&&!reviews([s.id,...s.scenes.map(scene=>scene.id)],['SCRIPT','SCRIPT_SCENE']).some(a=>a.status==='APPROVED');
    for(const project of projects){
      if(project.calendarId||project.publication||project.automationRun||project._count.workflows||(project.episodeImport&&!["FAILED","PAUSED"].includes(project.episodeImport.status)))continue;
      const plan=project.episodePlan;
      if(plan&&(plan.approvedStages.length||plan.handoffScriptId||hasContent(plan.references)||plan.revisions.some(r=>{
        const snapshot=r.snapshot;
        return !snapshot||typeof snapshot!=='object'||Array.isArray(snapshot)||hasContent(snapshot.approvedStages)||hasContent(snapshot.references)||typeof snapshot.scriptId==='string';
      })))continue;
      const script=project.scriptId?scripts.find(s=>s.id===project.scriptId):undefined;
      if(project.scriptId&&(!script||!safeScript(script)))continue;
      add('projects',project,project.title,plan?'Unapproved episode draft; removes its plan and revision history.':script?'Standalone project with an unused draft script; the script is retained.':'Unstarted project; linked idea, if any, is retained.',[plan?.revision,project.scriptId,script?.updatedAt,project.episodeImport?.status,project.episodeImport?.updatedAt]);
    }
    for(const script of scripts)if(!script.videoProject&&safeScript(script)){
      const history=reviews([script.id,...script.scenes.map(scene=>scene.id)],['SCRIPT','SCRIPT_SCENE']);
      add('scripts',script,script.title,`Unattached draft; removes ${script.scenes.length} scenes, ${script.versions.length} versions and ${history.length} unapproved reviews.`,[script.scenes,script.versions,history],history.map(a=>a.id));
    }
    for(const character of characters){
      const history=reviews([character.id],['CHARACTER']);
      if(linkedCharacters.has(character.id)||history.some(a=>a.status==='APPROVED')||[character.id,...character.versions.map(v=>v.id)].some(id=>structuredRefs.has(id)||allJobRefs.has(id)))continue;
      add('characters',character,character.name,`Unused draft character with no files or approved versions; removes ${character.versions.length} versions and ${history.length} unapproved reviews.`,[character.versions,history],history.map(a=>a.id));
    }
    for(const asset of assets){
      if(asset.channelId!==channelId||!terminal(asset.status)||asset.relativePath!==null||managedScripts.has(asset.scriptId)||managedScripts.has(sceneScripts.get(asset.sceneId??'')??'')||structuredRefs.has(asset.id)||JSON.stringify(asset.metadata).includes('\"APPROVED\"'))continue;
      const associated=jobsByAsset.get(asset.id)??[];
      if(associated.some(j=>j.channelId!==channelId||!terminal(j.status)||managedScripts.has(j.scriptId)||managedScripts.has(sceneScripts.get(j.sceneId??'')??''))||indirectJobRefs.has(asset.id))continue;
      const queueRows=associated.map(({id,queueName,queueJobId,updatedAt})=>({id,queueName,queueJobId,updatedAt})).sort((a,b)=>a.id.localeCompare(b.id));
      add('media',asset,asset.kind.replace(/_/g,' ')+' attempt',`Failed/cancelled media without a file; removes ${queueRows.length} terminal job records.`,asset.status,[],queueRows);
    }
    for(const render of renders)if(render.channelId===channelId&&terminal(render.status)&&!render.workflowManaged&&!render._count.outputs&&!referencedRenders.has(render.id)&&!managedScripts.has(render.scriptId)&&render.renderJobs.every(j=>terminal(j.status))){
      add('renders',render,render.title,`Standalone failed/cancelled render with no outputs; removes ${render.renderJobs.length} terminal job records and ${render._count.qualityChecks} quality checks.`,[render.status,render._count],[],render.renderJobs.map(j=>({id:j.id,queueName:'video-render',queueJobId:j.queueJobId,updatedAt:j.updatedAt})));
    }
    return result.sort((a,b)=>b.updatedAt.getTime()-a.updatedAt.getTime()||key(a).localeCompare(key(b)));
  }
}
