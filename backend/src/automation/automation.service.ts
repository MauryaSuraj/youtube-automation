import { EpisodeService } from '../episode/episode.service';
import { StudioVoiceSchema } from '../episode/voice-direction';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AutomationRun, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseResearchStrategy } from '../research/content-intelligence';
import { ResearchService } from '../research/research.service';
import { ProductionWorkflowService } from '../video-projects/production-workflow.service';
import { PublicationService } from '../publishing/publication.service';
import { AutomationConfigSchema, AutomationPolicySchema, nextFutureSlot } from './automation.schema';

const PREPARATION_LEASE_MS = 5 * 60_000;
const MAX_PREPARATION_ATTEMPTS = 2;
const OPEN = ['QUEUED','PREPARING','PRODUCING','PUBLISHING'] as const;
@Injectable()
export class AutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;
  constructor(private readonly prisma: PrismaService, private readonly research: ResearchService,
    private readonly workflows: ProductionWorkflowService, private readonly publications: PublicationService,private readonly episodes?:EpisodeService) {}
  onModuleInit(){ this.timer=setInterval(()=>this.wake(),30_000);this.timer.unref();this.wake(); }
  async onModuleDestroy(){this.stopping=true;clearInterval(this.timer);await this.running;}
  private wake(){
    if(this.stopping||this.running)return;
    this.running=this.scan().catch(e=>this.logger.warn('Autopilot scan: '+(e instanceof Error?e.message:String(e))))
      .finally(()=>{this.running=undefined;});
  }
  private async channel(ownerId:string,channelId:string){
    const channel=await this.prisma.channel.findFirst({where:{id:channelId,ownerId}});
    if(!channel)throw new NotFoundException('Channel not found');return channel;
  }
  async get(ownerId:string,channelId:string){
    await this.channel(ownerId,channelId);
    return {policy:await this.prisma.channelAutomation.findUnique({where:{channelId}}),
      runs:await this.prisma.automationRun.findMany({where:{channelId},orderBy:{createdAt:'desc'},take:30,
        include:{project:{select:{id:true,title:true,workflows:{orderBy:{createdAt:'desc'},take:1,select:{status:true,currentStage:true,message:true}},
          publication:{select:{status:true,youtubeVideoId:true,errorMessage:true}}}}}})};
  }
  async save(ownerId:string,channelId:string,body:unknown){
    await this.channel(ownerId,channelId);
    const parsed=AutomationPolicySchema.safeParse(body);
    if(!parsed.success)throw new BadRequestException(parsed.error.message);
    const v=parsed.data;const nextPublishAt=new Date(v.nextPublishAt);
    if(v.enabled&&nextPublishAt<=new Date(Date.now()+10*60_000))throw new BadRequestException('First scheduled slot must be at least 10 minutes in the future');
    if(v.enabled&&v.config.useYoutubeEvidence&&!process.env.YOUTUBE_API_KEY?.trim())throw new BadRequestException('Configure YOUTUBE_API_KEY or explicitly use estimated research');
    if(v.enabled&&v.config.autoUpload){
      const connection=await this.prisma.youtubeConnection.findUnique({where:{channelId}});
      if(!connection)throw new BadRequestException('Connect the YouTube channel before enabling automatic uploads');
    }
    const data={enabled:v.enabled,nextPublishAt,intervalHours:v.intervalHours,leadHours:v.leadHours,config:v.config,lastError:null};
    await this.prisma.channelAutomation.upsert({where:{channelId},create:{channelId,...data},update:data});
    this.wake();return this.get(ownerId,channelId);
  }
  async runNow(ownerId:string,channelId:string){
    const channel=await this.channel(ownerId,channelId);
    if(channel.status!=='ACTIVE')throw new ConflictException('Channel is not active');
    await this.prisma.$transaction(async tx=>{
      const policy=await tx.channelAutomation.findUnique({where:{channelId}});
      if(!policy)throw new BadRequestException('Save automation settings first');
      const config=AutomationConfigSchema.parse(policy.config);
      const date=nextFutureSlot(policy.nextPublishAt,policy.intervalHours,new Date());
      await this.createRun(tx,channelId,date,config);
      await tx.channelAutomation.update({where:{channelId},data:{nextPublishAt:new Date(date.getTime()+policy.intervalHours*3600_000),lastError:null}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    this.wake();return this.get(ownerId,channelId);
  }
  async retry(ownerId:string,channelId:string,runId:string,confirmedStopped:boolean){
    await this.channel(ownerId,channelId);
    const run=await this.prisma.automationRun.findFirst({where:{id:runId,channelId}});
    if(!run||!(run.status==='FAILED'||run.status==='PREPARING'&&(!run.preparationLeaseUntil||run.preparationLeaseUntil<new Date())&&run.updatedAt<new Date(Date.now()-15*60_000)&&confirmedStopped))
      throw new ConflictException('Only failed or confirmed stopped preparation may be retried');
    const projectId=run.projectId;
    if(projectId){
      const publication=await this.prisma.projectPublication.findUnique({where:{projectId}});
      if(publication&&['NEEDS_RECONCILIATION','UPLOADING','FAILED'].includes(publication.status))throw new ConflictException('Recover or retry the existing upload in Publishing first');
    }
    await this.prisma.$transaction(async tx=>{
      const open=await tx.automationRun.findFirst({where:{channelId,id:{not:runId},status:{in:[...OPEN]}}});
      if(open)throw new ConflictException('Another automation run is active');
      const claim=await tx.automationRun.updateMany({where:{id:runId,channelId,status:run.status,updatedAt:run.updatedAt},
        data:{status:projectId?'PREPARING':'QUEUED',message:'Retry requested',preparationToken:null,preparationLeaseUntil:null,preparationAttempts:0}});
      if(!claim.count)throw new ConflictException('Run changed; refresh first');
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    if(projectId){
      try{
        const latest=await this.prisma.productionWorkflow.findFirst({where:{projectId},orderBy:{createdAt:'desc'}});
        if(latest&&['FAILED','CANCELLED'].includes(latest.status)){
          const project=await this.prisma.videoProject.findUniqueOrThrow({where:{id:projectId}});
          await this.workflows.start(project.ownerId,channelId,project.id,AutomationConfigSchema.parse(run.config).workflowMode);
        }
        await this.prisma.automationRun.update({where:{id:runId},data:{status:'PRODUCING'}});
      }catch(error){await this.fail(runId,error);throw error;}
    }
    this.wake();return this.get(ownerId,channelId);
  }
  private async createRun(tx:Prisma.TransactionClient,channelId:string,date:Date,config:unknown){
    const existing=await tx.automationRun.findFirst({where:{channelId,status:{in:[...OPEN]}}});
    if(existing)throw new ConflictException('An automation run is still active for this channel');
    await tx.automationRun.create({data:{channelId,plannedDate:date,config:AutomationConfigSchema.parse(config),status:'QUEUED'}});
  }
  private async scan(){
    // Recover expired research preparation only. A previously started media/upload
    // job is not safe to replay and remains subject to its own recovery workflow.
    const expired = { status: 'PREPARING' as const, projectId: null, preparationToken: { not: null },
      preparationLeaseUntil: { lt: new Date() } };
    await this.prisma.automationRun.updateMany({ where: { ...expired, preparationAttempts: { lt: MAX_PREPARATION_ATTEMPTS } },
      data: { status: 'QUEUED', preparationToken: null, preparationLeaseUntil: null, message: 'Interrupted research preparation; retrying safely' } });
    await this.prisma.automationRun.updateMany({ where: { ...expired, preparationAttempts: { gte: MAX_PREPARATION_ATTEMPTS } },
      data: { status: 'FAILED', preparationToken: null, preparationLeaseUntil: null, message: 'Research preparation interrupted twice; inspect and retry manually' } });
    // A crash during operator retry can leave a project-bearing preparation.
    // Never start duplicate work: inspect the existing workflow on the next scan.
    await this.prisma.automationRun.updateMany({where:{status:'PREPARING',projectId:{not:null},preparationToken:null,updatedAt:{lt:new Date(Date.now()-15*60_000)}},
      data:{status:'PRODUCING',message:'Recovered an interrupted retry; checking the existing production workflow.'}});
    // Do not accumulate a backlog of expired slots while the PC is switched off.
    const policies=await this.prisma.channelAutomation.findMany({where:{enabled:true,channel:{status:'ACTIVE'}},orderBy:{nextPublishAt:'asc'},take:100});
    for(const policy of policies){
      if(this.stopping)return;
      const now=new Date();
      const date=nextFutureSlot(policy.nextPublishAt,policy.intervalHours,now);
      if(date.getTime()>now.getTime()+policy.leadHours*3600_000&&date.getTime()===policy.nextPublishAt.getTime())continue;
      try{
        await this.prisma.$transaction(async tx=>{
          const locked=await tx.channelAutomation.updateMany({where:{channelId:policy.channelId,enabled:true,nextPublishAt:policy.nextPublishAt,updatedAt:policy.updatedAt},data:{updatedAt:new Date()}});
          if(!locked.count)return;
          if(date.getTime()>now.getTime()+policy.leadHours*3600_000){
            await tx.channelAutomation.update({where:{channelId:policy.channelId},data:{nextPublishAt:date,lastError:'Missed slot skipped while offline or busy'}});return;
          }
          const open=await tx.automationRun.findFirst({where:{channelId:policy.channelId,status:{in:[...OPEN]}}});
          if(open){
            // Keep the slot while it is still viable; do not enqueue duplicates.
            if(date.getTime()!==policy.nextPublishAt.getTime())await tx.channelAutomation.update({where:{channelId:policy.channelId},data:{nextPublishAt:date,lastError:'Prior run still active; missed slot skipped'}});
            return;
          }
          await this.createRun(tx,policy.channelId,date,policy.config);
          await tx.channelAutomation.update({where:{channelId:policy.channelId},data:{nextPublishAt:new Date(date.getTime()+policy.intervalHours*3600_000),lastError:null}});
        },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
      }catch(error){this.logger.warn('Schedule claim: '+(error instanceof Error?error.message:String(error)));}
    }
    // Poll running projects and publications; no blocking provider calls in this loop.
    const active=await this.prisma.automationRun.findMany({where:{status:{in:['PRODUCING','PUBLISHING']},channel:{status:'ACTIVE'}},take:50,orderBy:{updatedAt:'asc'}});
    for(const run of active){
      try{await this.advance(run);}catch(e){await this.fail(run.id,e);}
    }
    // Only one research preparation at once per process. GPU scheduler serializes model inference across workers.
    const queued=await this.prisma.automationRun.findFirst({where:{status:'QUEUED',channel:{status:'ACTIVE'}},orderBy:{createdAt:'asc'},include:{channel:true}});
    if(queued&&!this.stopping){
      const token = randomUUID();
      const claim=await this.prisma.automationRun.updateMany({where:{id:queued.id,status:'QUEUED',projectId:null},
        data:{status:'PREPARING',message:'Researching original ideas',preparationToken:token,
          preparationLeaseUntil:new Date(Date.now()+PREPARATION_LEASE_MS),preparationAttempts:{increment:1}}});
      if(claim.count){
        const heartbeat = setInterval(() => {
          void this.prisma.automationRun.updateMany({
            where:{id:queued.id,status:'PREPARING',preparationToken:token,preparationLeaseUntil:{gt:new Date()}},
            data:{preparationLeaseUntil:new Date(Date.now()+PREPARATION_LEASE_MS)},
          }).catch(e=>this.logger.warn('Preparation heartbeat failed: '+String(e)));
        }, 30_000); heartbeat.unref();
        try{await this.prepare(queued,queued.channel.ownerId,queued.channel.timezone,token);}
        catch(e){await this.prisma.automationRun.updateMany({where:{id:queued.id,status:'PREPARING',preparationToken:token},
          data:{status:'FAILED',message:e instanceof Error?e.message:String(e),preparationToken:null,preparationLeaseUntil:null}});}
        finally{clearInterval(heartbeat);}
      }
    }
  }
  private async prepare(run:AutomationRun,ownerId:string,timezone:string,token:string){
    const config=AutomationConfigSchema.parse(run.config);
    const existing=await this.prisma.videoProject.findMany({where:{channelId:run.channelId,ownerId},select:{title:true},take:100,orderBy:{createdAt:'desc'}});
    const previous=new Set(existing.map(p=>p.title.normalize('NFC').trim().toLowerCase()));
    const result=await this.research.createResearch(ownerId,run.channelId,{
      prompt:config.researchPrompt+(config.productionMode==='VISUAL_STORY'&&process.env.VISUAL_VIDEO_PROVIDER==='cpu-template'?'\nCPU template only supports original rabbit-and-fox friendship stories involving a ledge, a wooden step, sharing an apple, star or gift, and meadow, snow or sunset settings. Suggest compatible titles only; do not imply arbitrary stories.':'')+'\nAvoid previously produced topics: '+JSON.stringify([...previous].slice(0,20)).slice(0,400),
      useYoutubeEvidence:config.useYoutubeEvidence,
    });
    const chosen=result?.ideas.find(idea=>!previous.has(idea.title.normalize('NFC').trim().toLowerCase()));
    if(!chosen)throw new Error('No fresh idea found; revise your research prompt');
    await this.prisma.$transaction(async tx=>{
      const locked=await tx.automationRun.updateMany({where:{id:run.id,status:'PREPARING',projectId:null,preparationToken:token,preparationLeaseUntil:{gt:new Date()}},data:{researchRunId:result!.id,updatedAt:new Date()}});
      if(!locked.count)throw new ConflictException('Preparation claim changed');
      await tx.contentIdea.update({where:{id:chosen.id},data:{status:'APPROVED'}});
      const calendar=await tx.contentCalendar.create({data:{ownerId,channelId:run.channelId,ideaId:chosen.id,title:chosen.title,
        plannedDate:run.plannedDate,timezone,status:'IN_PRODUCTION',notes:'Created by channel automation; research score is an estimate.'}});
      const project=await tx.videoProject.create({data:{ownerId,channelId:run.channelId,title:chosen.title.slice(0,200),ideaId:chosen.id,
        calendarId:calendar.id,productionMode:config.productionMode,...(parseResearchStrategy(chosen.researchStrategy)?{researchStrategy:parseResearchStrategy(chosen.researchStrategy)!}:{})}});
      await tx.automationRun.update({where:{id:run.id},data:{projectId:project.id,status:'PRODUCING',preparationToken:null,preparationLeaseUntil:null,message:'Project created; production starting'}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  }
  private async advance(run:AutomationRun){
    const config=AutomationConfigSchema.parse(run.config);
    if(!run.projectId)throw new Error('Automation project missing');
    const project=await this.prisma.videoProject.findFirst({where:{id:run.projectId,channelId:run.channelId},
      include:{channel:{include:{settings:true}},episodePlan:true,publication:true,workflows:{take:1,orderBy:{createdAt:'desc'}}}});
    if(!run.projectId||!project)throw new Error('Automation project missing');
    const workflow=project.workflows[0];
    if(!workflow){
      const studio=(project.channel?.settings?.aiPromptConfig as {productionStudio?:{visualMode?:string;voice?:unknown}}|null)?.productionStudio;
      const layered=config.productionMode==='NARRATED_STORY'&&studio?.visualMode==='layered-2d';
      if(!project.scriptId&&(project.episodePlan||layered)){
        if(!project.episodePlan){
          if(!this.episodes)throw new Error('Guided Episode Studio not available');
          const voice=StudioVoiceSchema.safeParse(studio?.voice);
          await this.episodes.start(project.ownerId,project.channelId,project.id,{premise:project.title,storyMode:'full-manuscript',genre:project.channel.niche||'Story',durationSeconds:Math.min(1800,Math.max(15,project.channel.defaultVideoDuration??60)),style:'Colored 2D graphic-novel animation, clean dark outlines, expressive faces, cel shading, detailed painted locations, no text',language:project.channel.language,aspectRatio:project.channel.preferredAspectRatio??"16:9",visualMode:'layered-2d',...(voice.success?{voice:voice.data}:{})});
        }
        await this.prisma.automationRun.update({where:{id:run.id},data:{message:'Open the guided episode project. Approve story, cast, backgrounds, dialogue and layer layouts, then send to production.'}});
        return;
      }
      await this.workflows.start(project.ownerId,project.channelId,project.id,layered||project.episodePlan?'HYBRID':config.workflowMode);return;
    }
    if(['FAILED','CANCELLED'].includes(workflow.status))throw new Error(workflow.message??'Production workflow did not complete');
    if(workflow.status!=='COMPLETED')return;
    const publication=project.publication;
    if(!publication)throw new Error('Final render is ready but publication metadata is missing');
    if(['UPLOADED_PRIVATE','SCHEDULED','PUBLISHED'].includes(publication.status)){
      await this.prisma.automationRun.update({where:{id:run.id},data:{status:'COMPLETED',message:'YouTube confirmed '+publication.status.toLowerCase().replaceAll('_',' ')}});return;
    }
    if(['FAILED','NEEDS_RECONCILIATION'].includes(publication.status))throw new Error(publication.errorMessage??'Upload requires attention');
    if(['QUEUED','UPLOADING'].includes(publication.status)){
      await this.prisma.automationRun.update({where:{id:run.id},data:{status:'PUBLISHING',message:'YouTube upload queued or running'}});return;
    }
    const policy=await this.prisma.channelAutomation.findUnique({where:{channelId:run.channelId}});
    const current=policy?AutomationConfigSchema.parse(policy.config):null;
    const permitted=config.autoUpload&&policy?.enabled&&current?.autoUpload&&current.workflowMode==='AUTOMATIC'&&
      current.publishMode===config.publishMode&&current.madeForKids===config.madeForKids&&current.syntheticContent===config.syntheticContent;
    if(!permitted){
      await this.prisma.automationRun.update({where:{id:run.id},data:{status:'COMPLETED',message:'Video and SEO ready; review or upload manually'}});return;
    }
    if((config.requirePackagingReview||current?.requirePackagingReview)&&(!publication.packagingApprovedAt||publication.status!=='READY')){
      await this.prisma.automationRun.update({where:{id:run.id},data:{message:'Final video and SEO ready. Review and approve the exact packaging in Publishing before automatic upload.'}});return;
    }
    if(config.madeForKids===null)throw new Error('Audience selection required');
    const request={madeForKids:config.madeForKids,syntheticContent:config.syntheticContent,mode:config.publishMode,...(config.publishMode==='SCHEDULED'?{publishAt:run.plannedDate.toISOString()}:{})};
    if(config.requirePackagingReview||current?.requirePackagingReview)await this.publications.queue(project.ownerId,project.channelId,project.id,request,true);
    else await this.publications.queue(project.ownerId,project.channelId,project.id,request);
    await this.prisma.automationRun.update({where:{id:run.id},data:{status:'PUBLISHING',message:'Upload queued'}});
  }
  private async fail(id:string,error:unknown){
    await this.prisma.automationRun.updateMany({where:{id,status:{in:[...OPEN]}},data:{status:'FAILED',message:error instanceof Error?error.message:String(error)}});
  }
}
