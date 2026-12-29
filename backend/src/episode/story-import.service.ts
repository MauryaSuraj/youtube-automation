import { BadRequestException,ConflictException,Injectable,Logger,NotFoundException,OnModuleDestroy,OnModuleInit } from '@nestjs/common';
import { EpisodeImport, Prisma } from '@prisma/client';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EpisodeService } from './episode.service';
import { ModelRegistryService } from '../ai/model-registry.service';
import { OllamaTextProvider } from '../ai/ollama-text-provider';
import { ProductionWorkflowService } from '../video-projects/production-workflow.service';
import { BriefSchema, ContentSchema, ReferenceSchema, STAGES, type Content } from './episode.schema';
import { StudioVoiceSchema } from './voice-direction';
import { spriteReferenceKey } from './layered-shot';
import { extractStoryFiles, type Upload } from './story-import-extractor';
import { ImportOptionsSchema, SourceSchema, splitManuscript, validatePackage } from './story-import-source';
import { nameKey, storyAssets, characterAssetIssue, classifySceneAssets } from './manuscript';
import { analyzeSegment, assembleStory, planImportedAsset, type Notes } from './story-import-planning';
const json=(x:unknown)=>x as Prisma.InputJsonValue;
const publicFields={projectId:true,status:true,mode:true,step:true,message:true,error:true,pauseRequested:true,updatedAt:true,heartbeat:true} as const;
export function requiredImportReferences(content:Content){
  const keys=new Set<string>();
  for(const group of content.shots??[])for(const s of group.shots){
    keys.add('environment:'+s.environmentId);
    for(const c of s.characterIds)keys.add('character:'+c);
    if(s.engine==='layered-2d')for(const l of s.layers??[]){
      keys.add(spriteReferenceKey(l.characterId,l.view));
      if(l.lipSync==='amplitude')keys.add(spriteReferenceKey(l.characterId,'speaking'));
    }
  }
  return [...keys].sort((a,b)=>a.split(':').length-b.split(':').length);
}
@Injectable()
export class StoryImportService implements OnModuleInit,OnModuleDestroy {
  private readonly logger=new Logger(StoryImportService.name);
  private timer?:NodeJS.Timeout;private busy?:Promise<void>;private stopping=false;
  constructor(private readonly prisma:PrismaService,private readonly episodes:EpisodeService,private readonly models:ModelRegistryService,
    private readonly writer:OllamaTextProvider,private readonly workflows:ProductionWorkflowService){}
  onModuleInit(){this.timer=setInterval(()=>this.wake(),3000);this.wake()}
  async onModuleDestroy(){this.stopping=true;if(this.timer)clearInterval(this.timer);await this.busy}
  private wake(){if(this.stopping||this.busy)return;this.busy=this.tick().catch(e=>this.logger.error('Story import scheduler: '+String(e))).finally(()=>{this.busy=undefined})}
  private async project(ownerId:string,channelId:string,projectId:string){
    const p=await this.prisma.videoProject.findFirst({where:{id:projectId,ownerId,channelId},include:{channel:true,episodePlan:true}});
    if(!p)throw new NotFoundException('Video project not found in this channel');return p;
  }
  async preview(ownerId:string,channelId:string,projectId:string,files:Upload[]){
    const p=await this.project(ownerId,channelId,projectId);
    if(p.episodePlan||p.scriptId||p.productionMode!=='NARRATED_STORY')throw new ConflictException('Use a new narrated project without an existing episode or script.');
    return extractStoryFiles(files,p.channel.language);
  }
  async start(ownerId:string,channelId:string,projectId:string,body:unknown){
    const p=await this.project(ownerId,channelId,projectId);
    const parsed=z.object({source:SourceSchema,options:ImportOptionsSchema}).strict().safeParse(body);
    if(!parsed.success)throw new BadRequestException(parsed.error.issues.map(i=>i.path.join('.')+': '+i.message).join('; '));
    const {source,options}=parsed.data;
    const segments=source.format==='manuscript'?splitManuscript(source.text!,options.speakerLabels):[];
    const duration=segments.length?segments.reduce((n,s)=>n+s.durationSeconds,0):source.package!.story!.scenes.reduce((n,s)=>n+s.durationSeconds,0);
    const settings=await this.prisma.channelSettings.findUnique({where:{channelId}});
    const config=(settings?.aiPromptConfig as {productionStudio?:{voice?:unknown}}|null)?.productionStudio;
    const voice=StudioVoiceSchema.safeParse(config?.voice);
    const checked=BriefSchema.safeParse({premise:p.title.slice(0,5000),genre:options.genre,durationSeconds:duration,storyMode:'full-manuscript',visualMode:options.visualMode,style:options.style,language:p.channel.language,aspectRatio:p.channel.preferredAspectRatio,...(voice.success?{voice:voice.data}:{})});
    if(!checked.success)throw new BadRequestException('The manuscript runtime or channel settings are not supported.');
    if(source.package?.story)try{validatePackage(source.package,{...checked.data,voice:undefined})}catch(e){throw new BadRequestException('Production package: '+(e instanceof Error?e.message:String(e)))}
    // Initial episode and durable import row are created in the same transaction.
    await this.episodes.start(ownerId,channelId,projectId,checked.data,source.package?.story?{story:source.package.story}:undefined,{source:json({source,segments}),mode:options.mode});
    this.wake();return this.status(ownerId,channelId,projectId);
  }
  async status(ownerId:string,channelId:string,projectId:string){
    await this.project(ownerId,channelId,projectId);
    return this.prisma.episodeImport.findUnique({where:{projectId},select:publicFields});
  }
  async resume(ownerId:string,channelId:string,projectId:string,body:unknown){
    await this.project(ownerId,channelId,projectId);
    const run=await this.prisma.episodeImport.findUnique({where:{projectId}});
    if(!run)throw new NotFoundException('No import run');
    if(run.status==='INTERRUPTED'&&(body as {confirmedStopped?:boolean}|null)?.confirmedStopped!==true)throw new ConflictException('Verify the previous worker and GPU jobs stopped before resuming.');
    const changed=await this.prisma.episodeImport.updateMany({where:{projectId,status:run.status,updatedAt:run.updatedAt,AND:{status:{in:['PAUSED','WAITING_REVIEW','FAILED','INTERRUPTED']}}},data:{status:'QUEUED',error:null,pauseRequested:false,message:'Resuming from the last saved step'}});
    if(!changed.count)throw new ConflictException('The import is already running or complete.');
    this.wake();return this.status(ownerId,channelId,projectId);
  }
  async pause(ownerId:string,channelId:string,projectId:string){
    await this.project(ownerId,channelId,projectId);
    await this.prisma.episodeImport.updateMany({where:{projectId,status:'RUNNING'},data:{pauseRequested:true}});
    await this.prisma.episodeImport.updateMany({where:{projectId,status:{in:['QUEUED','WAITING_REVIEW']}},data:{status:'PAUSED',pauseRequested:false,message:'Paused. Completed work is retained.'}});
    return this.status(ownerId,channelId,projectId);
  }
  private async tick(){
    // Do not automatically replay a GPU call after an uncertain worker crash.
    await this.prisma.episodeImport.updateMany({where:{status:'RUNNING',heartbeat:{lt:new Date(Date.now()-120000)}},data:{status:'INTERRUPTED',claimToken:null,error:'The worker stopped heartbeating. Verify provider jobs and GPU reservation before resuming.'}});
    const run=await this.prisma.episodeImport.findFirst({where:{status:'QUEUED'},orderBy:{updatedAt:'asc'},include:{project:true}});
    if(!run)return;
    const claimToken=randomUUID();
    const claim=await this.prisma.episodeImport.updateMany({where:{projectId:run.projectId,status:'QUEUED',updatedAt:run.updatedAt},data:{status:'RUNNING',heartbeat:new Date(),claimToken,error:null}});
    if(!claim.count)return;
    const heartbeat=setInterval(()=>void this.prisma.episodeImport.updateMany({where:{projectId:run.projectId,status:'RUNNING',claimToken},data:{heartbeat:new Date()}}).catch(()=>{}),15000);
    try{
      const result=await this.unit({...run,claimToken},run.project.ownerId,run.project.channelId);
      const current=await this.prisma.episodeImport.findUnique({where:{projectId:run.projectId}});
      if(!current||current.status!=='RUNNING'||current.claimToken!==claimToken)return;
      // A pause requested during completion must not be lost.
      const finish=(paused:boolean)=>this.prisma.episodeImport.updateMany({where:{projectId:run.projectId,status:'RUNNING',claimToken,pauseRequested:paused},data:{...result,status:paused&&result.status!=='COMPLETED'?'PAUSED':result.status,pauseRequested:false,heartbeat:null,claimToken:null}});
      if(!(await finish(current.pauseRequested)).count)await finish(!current.pauseRequested);
    }catch(e){
      await this.prisma.episodeImport.updateMany({where:{projectId:run.projectId,status:'RUNNING',claimToken},data:{status:'FAILED',claimToken:null,error:(e instanceof Error?e.message:String(e)).slice(0,1500),heartbeat:null,pauseRequested:false}});
    }finally{clearInterval(heartbeat)}
  }
  private async unit(run:EpisodeImport,owner:string,channel:string):Promise<Prisma.EpisodeImportUpdateManyMutationInput&{status:string}>{
    const p=run.projectId;
    const plan=await this.prisma.episodePlan.findUniqueOrThrow({where:{projectId:p}});
    const {source,segments}=run.source as unknown as {source:z.infer<typeof SourceSchema>;segments:ReturnType<typeof splitManuscript>};
    const brief=BriefSchema.parse(plan.brief),content=ContentSchema.parse(plan.content),refs=ReferenceSchema.parse(plan.references);
    const queued=(step:string,message:string)=>({status:'QUEUED',step,message});
    const review=(step:string,message:string)=>({status:'WAITING_REVIEW',step,message});
    const mark=async(step:string)=>{const changed=await this.prisma.episodeImport.updateMany({where:{projectId:p,status:'RUNNING',claimToken:run.claimToken},data:{step}});if(!changed.count)throw new ConflictException('Import worker claim changed')};
    if(plan.handoffScriptId){
      await mark('Starting media production');
      const existing=await this.workflows.latest(owner,channel,p);
      if(!existing)await this.workflows.start(owner,channel,p,'HYBRID');
      return {status:'COMPLETED',step:'Production workflow started',message:'Review generated media and the final preview in the video project. Nothing is published automatically.'};
    }
    if(!content.story){
      const notes=run.analysis as unknown as Notes[];
      if(notes.length<segments.length){
        await mark('Analyzing manuscript '+(notes.length+1)+' of '+segments.length);
        const model=await this.models.resolve('script',channel);
        const item=await analyzeSegment(this.writer,model,segments[notes.length],notes,segments[notes.length+1]);
        return {...queued('Analyzing manuscript', (notes.length+1)+' of '+segments.length+' passages analyzed'),analysis:json([...notes,item])};
      }
      await mark('Saving original manuscript');
      const project=await this.project(owner,channel,p);
      const story=assembleStory(project.title.slice(0,200),segments,notes);
      await this.episodes.save(owner,channel,p,'story',{revision:plan.revision,data:story});
      return queued('Story imported','Original spoken text preserved. Preparing the production plan.');
    }
    const badCast=content.characters?.map(c=>characterAssetIssue(c.name,content.story)).filter(Boolean)??[];
    if(badCast.length)return review('characters',badCast.join(' '));
    for(const stage of STAGES){
      if(plan.approvedStages.includes(stage))continue;
      await mark('Preparing '+stage);
      const imported=source.package?.[stage];
      const data=content[stage];
      if(data===undefined&&imported!==undefined){
        await this.episodes.save(owner,channel,p,stage,{revision:plan.revision,data:imported});
        return queued(stage,'Reused supplied '+stage+' from the production package.');
      }
      if(stage==='characters'||stage==='environments'){
        const inventory=storyAssets(content.story);
        const assets=stage==='characters'?[...inventory.characters,...inventory.entities].filter((a,i,all)=>all.findIndex(x=>nameKey(x.name)===nameKey(a.name))===i):inventory.locations;
        if(assets.length>20)throw new BadRequestException('More than 20 '+stage+' were identified. Review and consolidate story asset names or split the episode.');
        const existing=content[stage]??[];
        const asset=assets.find(a=>!existing.some(x=>nameKey(x.name)===nameKey(a.name)));
        if(asset){
          const prefix=stage==='characters'?'CHAR':'ENV';let index=1;
          while(existing.some(x=>x.id===prefix+String(index).padStart(3,'0')))index++;
          await mark('Preparing '+stage+': '+asset.name);
          const model=await this.models.resolve('script',channel);
          const context=content.story.scenes.filter(s=>s.assets&&[...s.assets.characters,...s.assets.entities,...s.assets.locations].some(a=>nameKey(a.name)===nameKey(asset.name))).slice(0,5).map(s=>({event:s.event,objects:s.assets?classifySceneAssets(s.assets,s.manuscript).objects:[]}));
          const profile=await planImportedAsset(this.writer,model,stage,asset,prefix+String(index).padStart(3,'0'),brief.style,context);
          await this.episodes.save(owner,channel,p,stage,{revision:plan.revision,data:[...existing,profile]});
          return queued(stage,'Saved '+asset.name+' ('+(existing.length+1)+' of '+assets.length+').');
        }
        if(data===undefined&&stage==='characters'){
          await this.episodes.save(owner,channel,p,stage,{revision:plan.revision,data:[]});
          return queued(stage,'No visible or speaking characters were identified.');
        }
      }
      if(stage==='screenplay'||stage==='shots'){
        const missing=content.story.scenes.find(s=>!content[stage]?.some(g=>g.sceneId===s.id));
        if(missing){
          await this.episodes.generate(owner,channel,p,stage,{revision:plan.revision,sceneId:missing.id});
          return queued(stage,stage+' saved for '+missing.id+'. Continuing with remaining scenes.');
        }
      }else if(data===undefined){
        await this.episodes.generate(owner,channel,p,stage,{revision:plan.revision});
        return queued(stage,'Generated '+stage+'. Validating next.');
      }
      if(run.mode==='guided')return review(stage,'Review and approve '+stage+' in Guided Episode Studio, then resume.');
      await this.episodes.approve(owner,channel,p,stage,{revision:plan.revision},true);
      return queued(stage,stage+' passed structural validation. Continuing.');
    }
    const keys=requiredImportReferences(content);
    // Generate base/backgrounds first. Sprite variants rely on reviewed base cutouts.
    const missing=keys.find(k=>!refs[k]&&(k.split(':').length<3||refs[k.split(':').slice(0,2).join(':')]?.approved));
    if(missing){
      await mark('Generating reference '+missing);
      await this.episodes.generateReference(owner,channel,p,missing,{revision:plan.revision});
      return queued('Generating references','Generated '+missing+'. Existing references are retained.');
    }
    const unapproved=keys.filter(k=>!refs[k]?.approved);
    if(unapproved.length)return review('Reference review',unapproved.length+' reference images need review or a reviewed base sprite. Approve or replace them, then resume.');
    await mark('Sending episode to production');
    await this.episodes.handoff(owner,channel,p,{revision:plan.revision});
    return queued('Production handoff','Approved manuscript and shots handed off. Preparing media jobs.');
  }
}
