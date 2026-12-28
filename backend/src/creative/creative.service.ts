import { characterFields, parseCharacterProfile, requireCompleteSheet } from './character-sheet';
import * as path from 'node:path';
import { sceneRevision } from '../common/production-prerequisites';
import { reusedAssetMetadata } from '../episode/asset-reuse';
import { LayeredPlanSchema } from '../episode/layered-shot';
import { episodeShot } from '../episode/episode-shot';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateCharacterDto, CharacterAssetDto } from './dto/character.dto';
import { UpdateSceneDto } from './dto/scene.dto';
import { ReviewApprovalDto } from './dto/approval.dto';
import { completeWorkflowStage, WorkflowClaim } from '../video-projects/workflow-fence';

@Injectable()
export class CreativeService {
  constructor(private readonly prisma: PrismaService) {}

  async characters(ownerId: string, channelId: string) {
    await this.ensureChannel(ownerId, channelId);
    const characters=await this.prisma.character.findMany({
      where: { ownerId, channelId },
      include: { versions: { include: { assets: {where:{kind:{not:{startsWith:'archived:'}}}} }, orderBy: { version: 'desc' } } },
      orderBy: { name: 'asc' },
    });
    const reviews=characters.length?await this.prisma.approval.findMany({where:{ownerId,entityType:'CHARACTER',entityId:{in:characters.map(c=>c.id)}},orderBy:{createdAt:'desc'}}):[];
    return characters.map(c=>({...c,versions:c.versions.map(v=>({...v,review:reviews.find(a=>a.entityId===c.id&&a.version===v.version)??null}))}));
  }

  private versionData(dto:CreateCharacterDto){
    // The structured profile is the source of truth, with old independent fields preserved for legacy clients.
    if(dto.profile){
      const profile=parseCharacterProfile(dto.profile);
      return {...characterFields(profile),profile:profile as Prisma.InputJsonObject};
    }
    return {ageDescription:dto.ageDescription??'Not specified',appearance:dto.appearance??'Not specified',
      clothing:dto.clothing??'Not specified',hairstyle:dto.hairstyle??'Not specified',skinTone:dto.skinTone??'Not specified',
      personality:dto.personality??'Not specified',voiceProfile:(dto.voiceProfile??{}) as Prisma.JsonObject,
      expressions:(dto.expressions??[]) as Prisma.JsonArray,poses:(dto.poses??[]) as Prisma.JsonArray,profile:{}};
  }

  async createCharacter(ownerId:string,channelId:string,dto:CreateCharacterDto){
    await this.ensureChannel(ownerId,channelId);
    const data=this.versionData(dto);
    try{
      return await this.prisma.$transaction(async tx=>{
        const character=await tx.character.create({data:{ownerId,channelId,name:dto.name.trim(),description:dto.description.trim(),status:'DRAFT'}});
        await tx.characterVersion.create({data:{...data,characterId:character.id,version:1,approved:false}});
        await tx.approval.create({data:{ownerId,entityId:character.id,entityType:'CHARACTER',status:'PENDING',version:1}});
        return tx.character.findUnique({where:{id:character.id},include:{versions:{include:{assets:true},orderBy:{version:'desc'}}}});
      });
    }catch(error){
      if(error instanceof Prisma.PrismaClientKnownRequestError&&error.code==='P2002')throw new ConflictException('A character with this name exists; edit the existing character instead.');
      throw error;
    }
  }

  async newCharacterVersion(ownerId:string,channelId:string,characterId:string,dto:CreateCharacterDto){
    const data=this.versionData(dto);
    try{
      return await this.prisma.$transaction(async tx=>{
        const character=await tx.character.findFirst({where:{id:characterId,ownerId,channelId},include:{versions:{orderBy:{version:'desc'},take:1}}});
        if(!character)throw new NotFoundException('Character not found');
        if(character.status==='ARCHIVED')throw new BadRequestException('Archived characters cannot be edited');
        const latest=character.versions[0];if(!latest)throw new ConflictException('Character has no version');
        if(dto.expectedVersion!==undefined&&dto.expectedVersion!==latest.version)throw new ConflictException('Character changed; refresh before editing');
        // Fence in-flight image operations and close superseded pending reviews, keeping approved history immutable.
        await tx.characterVersion.update({where:{id:latest.id},data:{sheetRevision:{increment:1}}});
        await tx.approval.updateMany({where:{ownerId,entityId:characterId,entityType:'CHARACTER',status:'PENDING'},data:{status:'CHANGES_REQUESTED',comments:'Superseded by a new revision',reviewedAt:new Date()}});
        const created=await tx.characterVersion.create({data:{...data,characterId,version:latest.version+1,approved:false}});
        const hasApproved=await tx.characterVersion.count({where:{characterId,approved:true}});
        await tx.character.update({where:{id:characterId},data:{name:dto.name.trim(),description:dto.description.trim(),status:hasApproved?'ACTIVE':'DRAFT'}});
        await tx.approval.create({data:{ownerId,entityId:characterId,entityType:'CHARACTER',status:'PENDING',version:created.version}});
        return created;
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    }catch(error){
      if(error instanceof Prisma.PrismaClientKnownRequestError&&['P2002','P2034'].includes(error.code))throw new ConflictException('Character was changed or this name exists; refresh and retry.');
      throw error;
    }
  }

  async addCharacterAsset(ownerId:string,channelId:string,characterId:string,_version:number,_dto:CharacterAssetDto){
    await this.ensureOwnedCharacter(ownerId,channelId,characterId);
    throw new BadRequestException('Use the Character Studio image upload or generation endpoints; arbitrary storage paths cannot be attached.');
  }

  async sceneBreakdown(
    ownerId: string, channelId: string, scriptId: string,
    workflow?: { claim: WorkflowClaim; scriptVersion: number },
  ) {
    await this.ensureOwnedScript(ownerId, channelId, scriptId);
    const script = await this.prisma.script.findUnique({ where: { id: scriptId } });
    if (!script) throw new NotFoundException('Script not found');
    const content = script.content as {
      scenes?: Array<{
        sceneNumber: number;
        sceneTitle: string;
        durationSeconds: number;
        narration: string;
        visualDescription: string;
        motionPrompt?: string;
      }>;
    };
    if (!content.scenes?.length) {
      throw new BadRequestException('Script does not contain a scene breakdown');
    }

    return this.prisma.$transaction(async (transaction) => {
      if (workflow) {
        const current = await transaction.script.findFirst({ where: { id: scriptId, ownerId, channelId } });
        const approved = await transaction.approval.findFirst({
          where: { ownerId, entityId: scriptId, entityType: 'SCRIPT', version: workflow.scriptVersion, status: 'APPROVED' },
        });
        if (!current || current.version !== workflow.scriptVersion || current.status !== 'APPROVED' || !approved ||
            script.version !== current.version) {
          throw new BadRequestException('The approved script changed before storyboard creation');
        }
      }
      const existing = await transaction.scriptScene.findMany({
        where: { scriptId, ownerId, channelId },
        select: { sceneNumber: true },
      });
      const existingNumbers = new Set(existing.map((scene) => scene.sceneNumber));
      for (const scene of content.scenes!) {
        if (existingNumbers.has(scene.sceneNumber)) continue;
        await transaction.scriptScene.create({
          data: {
            ownerId,
            channelId,
            scriptId,
            sceneNumber: scene.sceneNumber,
            sceneTitle: scene.sceneTitle,
            durationSeconds: scene.durationSeconds,
            narration: scene.narration,
            visualDescription: scene.visualDescription,
            dialogues: [],
            characterIds: [],
            soundEffects: [],
            subtitleText: scene.narration,
            imagePrompt: scene.visualDescription,
            animationDirection: scene.motionPrompt,
          },
        });
        existingNumbers.add(scene.sceneNumber);
      }
      const approval = await transaction.approval.findFirst({
        where: { ownerId, entityId: scriptId, entityType: 'SCRIPT', version: script.version },
      });
      if (!approval) {
        await transaction.approval.create({
          data: {
            ownerId,
            entityId: scriptId,
            entityType: 'SCRIPT',
            status: 'PENDING',
            version: script.version,
          },
        });
      }
      const scenes = await transaction.scriptScene.findMany({
        where: { scriptId, ownerId, channelId },
        orderBy: { sceneNumber: 'asc' },
      });
      if (workflow) {
        await completeWorkflowStage(transaction, workflow.claim, 'STORYBOARD',
          { scriptId, scriptVersion: workflow.scriptVersion, sceneIds: scenes.map((scene) => scene.id) }, {
            status: 'WAITING_MANUAL', stage: 'MEDIA',
            message: 'Storyboard is ready. Media generation is the next stage.',
          });
      }
      return scenes;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async scenes(ownerId: string, channelId: string, scriptId: string) {
    await this.ensureOwnedScript(ownerId, channelId, scriptId);
    return this.prisma.scriptScene.findMany({
      where: { ownerId, channelId, scriptId },
      orderBy: { sceneNumber: 'asc' },
    });
  }

  async updateScene(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
    dto: UpdateSceneDto,
  ) {
    await this.ensureOwnedScript(ownerId, channelId, scriptId);
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: sceneId, scriptId, ownerId, channelId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    if (dto.characterIds?.length) {
      await this.validateCharacterIds(ownerId, channelId, dto.characterIds);
    }
    const { expectedScriptVersion, shotEngine, layeredCamera, layeredAtmosphere, musicMood, ...changes } = dto;
    const directorEdit=layeredCamera!==undefined||layeredAtmosphere!==undefined||musicMood!==undefined;
    if (!Object.keys(changes).length && !shotEngine&&!directorEdit) return scene;
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const script = await transaction.script.findFirst({ where: { id: scriptId, ownerId, channelId } });
        if (!script) throw new NotFoundException('Script not found');
        if (expectedScriptVersion !== undefined && script.version !== expectedScriptVersion) {
          throw new ConflictException('The script changed while editing; refresh the project and try again');
        }
        const cinematic = episodeShot(script.content, sceneId);
        if(cinematic?.engine==='layered-2d'&&(!directorEdit||Object.keys(changes).length||shotEngine))throw new BadRequestException('2D cast, timing and speech remain locked. Edit camera, atmosphere or music in the timeline.');
        if(directorEdit){
          if(!cinematic||expectedScriptVersion===undefined||shotEngine||Object.keys(changes).length)throw new BadRequestException('Director edits require a current guided shot version and must be saved separately.');
          if((layeredCamera!==undefined||layeredAtmosphere!==undefined)&&!cinematic.layeredPlan)throw new BadRequestException('Camera and atmospheric controls are for 2D shots.');
          if(await transaction.productionWorkflow.findFirst({where:{project:{ownerId,channelId,scriptId},status:{in:['ACTIVE','WAITING_APPROVAL','WAITING_MANUAL','WAITING_RENDER']}}}))throw new ConflictException('Stop the production workflow before changing the timeline.');
        }
        const visualChange=!!cinematic?.layeredPlan&&((layeredCamera!==undefined&&layeredCamera!==cinematic.layeredPlan.camera)||(layeredAtmosphere!==undefined&&layeredAtmosphere!==(cinematic.layeredPlan.atmosphere??'none')));
        const updatedLayered=visualChange?LayeredPlanSchema.parse({...cinematic!.layeredPlan,...(layeredCamera!==undefined?{camera:layeredCamera}:{}),...(layeredAtmosphere!==undefined?{atmosphere:layeredAtmosphere}:{})}):undefined;
        if(directorEdit&&!visualChange&&(musicMood===undefined||musicMood===(cinematic?.musicMood??'auto')))return scene;
        if(shotEngine&&!cinematic)throw new BadRequestException('Still-motion fallback is only available for guided episode shots');
        const currentScene=cinematic?await transaction.scriptScene.findFirst({where:{id:sceneId,scriptId,ownerId,channelId}}):scene;
        if(!currentScene)throw new NotFoundException('Scene not found');
        if(cinematic && changes.narration!==undefined && cinematic.speech?.some(s=>s.speaker!=='narrator') && changes.narration!==currentScene.narration)
          throw new BadRequestException('Dialogue is speaker-locked; change the creative plan in a new episode rather than losing speaker assignment.');
        if (cinematic) {
          if(changes.dialogues!==undefined)throw new BadRequestException('Dialogue and speaker assignments are locked to the approved screenplay.');
          if(changes.visualDescription!==undefined&&changes.imagePrompt===undefined)changes.imagePrompt=changes.visualDescription;
          if(changes.narration!==undefined&&changes.subtitleText===undefined)changes.subtitleText=changes.narration;
          if (changes.characterIds !== undefined && JSON.stringify(changes.characterIds) !== JSON.stringify(currentScene.characterIds)) {
            throw new BadRequestException('The cast is pinned to the approved episode. Develop a new episode to change it.');
          }
          if (changes.durationSeconds !== undefined && (!Number.isInteger(changes.durationSeconds) || changes.durationSeconds < 1 ||
              changes.durationSeconds > ((shotEngine??cinematic.engine) === 'ltx' ? 5 : 30))) {
            throw new BadRequestException('Shot duration must fit its approved animation engine (1–5s LTX, 1–30s still motion).');
          }
        }
        if (script.productionMode === 'VISUAL_STORY') {
          if ((changes.narration !== undefined && changes.narration !== '') ||
              (changes.subtitleText !== undefined && changes.subtitleText !== '') ||
              (changes.dialogues?.length ?? 0) > 0) {
            throw new BadRequestException('Visual story scenes must not contain narration, dialogue or subtitles');
          }
          if (changes.durationSeconds !== undefined && (!Number.isInteger(changes.durationSeconds) || changes.durationSeconds < 1 || changes.durationSeconds > 15)) {
            throw new BadRequestException('Visual story shots must be between 1 and 15 seconds');
          }
          if (changes.visualDescription !== undefined && (changes.visualDescription?.trim().length ?? 0) < 10 ||
              changes.animationDirection !== undefined && (changes.animationDirection?.trim().length ?? 0) < 10) {
            throw new BadRequestException('Visual description and motion direction must contain at least 10 characters');
          }
        }
        const beforeScenes=cinematic?await transaction.scriptScene.findMany({where:{scriptId,ownerId,channelId}}):[];
        const updated = await transaction.scriptScene.update({
          where: { id: sceneId },
          data: {
            ...changes,
            dialogues: changes.dialogues as Prisma.JsonArray | undefined,
            soundEffects: changes.soundEffects as Prisma.JsonArray | undefined,
          },
        });
        const scenes = await transaction.scriptScene.findMany({
          where: { scriptId, ownerId, channelId },
          orderBy: { sceneNumber: 'asc' },
        });
        if (script.productionMode === 'VISUAL_STORY' && scenes.reduce((total, item) => total + item.durationSeconds, 0) > 180) {
          throw new BadRequestException('Visual stories must be at most 180 seconds');
        }
        const previous = script.content && typeof script.content === 'object' && !Array.isArray(script.content)
          ? script.content : {};
        const snapshot: Prisma.InputJsonObject = {
          ...previous,
          scenes: scenes.map(({ id, sceneNumber, sceneTitle, durationSeconds, narration,
            dialogues, characterIds, backgroundDescription, visualDescription, cameraDirection,
            animationDirection, soundEffects, subtitleText, imagePrompt, continuityNotes }) => ({
            id, sceneNumber, sceneTitle, durationSeconds, narration,
            ...(episodeShot(previous,id)?{episodeShot:{
              ...episodeShot(previous,id),
              ...(id===sceneId&&shotEngine?{engine:shotEngine}:{}),
              ...(id===sceneId&&updatedLayered?{layeredPlan:updatedLayered}:{}),
              ...(id===sceneId&&musicMood!==undefined?{musicMood}:{}),
              ...(id===sceneId&&changes.narration!==undefined&&changes.narration!==currentScene.narration?{speech:changes.narration.trim()?[{speaker:'narrator',text:changes.narration}]:[]}:{}),
            } as unknown as Prisma.InputJsonObject}:{}),
            dialogues: dialogues as Prisma.InputJsonValue, characterIds, backgroundDescription,
            visualDescription, cameraDirection, animationDirection,
            soundEffects: soundEffects as Prisma.InputJsonValue, subtitleText, imagePrompt, continuityNotes,
          })),
        };
        const version = script.version + 1;
        await transaction.script.update({
          where: { id: scriptId },
          data: { version, status: 'DRAFT', content: snapshot },
        });
        if(cinematic){
          const oldRevisions=new Map(beforeScenes.map(s=>[s.id,sceneRevision(s)]));
          const newRevisions=new Map(scenes.map(s=>[s.id,sceneRevision(s)]));
          const assets=await transaction.mediaAsset.findMany({where:{ownerId,channelId,scriptId,status:'READY',kind:{in:['SCENE_IMAGE','VOICE_AUDIO','SCENE_VIDEO']}}});
          for(const asset of assets){
            if(!asset.sceneId||!asset.relativePath||!oldRevisions.has(asset.sceneId)||!newRevisions.has(asset.sceneId))continue;
            if(shotEngine&&asset.sceneId===sceneId&&asset.kind==='SCENE_VIDEO')continue;
            if(visualChange&&asset.sceneId===sceneId&&asset.kind!=='VOICE_AUDIO')continue;
            const metadata=reusedAssetMetadata(asset.metadata,script.version,version,oldRevisions.get(asset.sceneId)!,newRevisions.get(asset.sceneId)!);
            if(metadata)await transaction.mediaAsset.update({where:{id:asset.id},data:{metadata}});
          }
        }
        await transaction.scriptVersion.create({
          data: { scriptId, version, content: snapshot, modelName: script.modelName, promptId: script.promptId },
        });
        await transaction.approval.create({
          data: { ownerId, entityId: scriptId, entityType: 'SCRIPT', status: 'PENDING', version },
        });
        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('The script changed while editing; refresh the project and try again');
      }
      throw error;
    }
  }

  async approvals(ownerId: string, status?: string, channelId?: string) {
    const approvals = await this.prisma.approval.findMany({
      where: {
        ownerId,
        ...(status ? { status: status as never } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!channelId) return approvals;

    const scripts = await this.prisma.script.findMany({
      where: { ownerId, channelId },
      select: { id: true },
    });
    const characters = await this.prisma.character.findMany({
      where: { ownerId, channelId },
      select: { id: true },
    });
    const allowedIds = new Set([
      ...scripts.map((script) => script.id),
      ...characters.map((character) => character.id),
    ]);
    return approvals.filter((approval) => allowedIds.has(approval.entityId));
  }

  async reviewApproval(ownerId: string, approvalId: string, dto: ReviewApprovalDto) {
    const approval = await this.prisma.approval.findFirst({
      where: { id: approvalId, ownerId },
    });
    if (!approval) throw new NotFoundException('Approval not found');
    if (!['APPROVED','CHANGES_REQUESTED','REJECTED'].includes(dto.status)) throw new BadRequestException('Choose approve or request changes');
    if (approval.status !== 'PENDING') {
      throw new BadRequestException('Approval has already been reviewed');
    }
    return this.prisma.$transaction(async (transaction) => {
      if(approval.entityType==='CHARACTER'){
        const character=await transaction.character.findFirst({where:{id:approval.entityId,ownerId},include:{versions:{orderBy:{version:'desc'},take:1,include:{assets:true}}}});
        const latest=character?.versions[0];
        if(!character||!latest||latest.version!==approval.version||latest.approved)throw new ConflictException('This character revision is not current; open Character Studio');
        if(dto.status==='APPROVED')await requireCompleteSheet(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),latest.profile,latest.assets);
        const fence=await transaction.characterVersion.updateMany({where:{id:latest.id,approved:false,sheetRevision:latest.sheetRevision},data:{sheetRevision:{increment:1}}});
        if(!fence.count)throw new ConflictException('Character sheet changed while reviewing; refresh');
      }
      const pending=await transaction.approval.updateMany({where:{id:approvalId,ownerId,status:'PENDING'},data:{status:dto.status,reviewerId:ownerId,comments:dto.comments,reviewedAt:new Date()}});
      if(!pending.count)throw new ConflictException('Approval changed; refresh');
      const reviewed = await transaction.approval.findUnique({
        where: { id: approvalId },
      });
      if (approval.entityType === 'CHARACTER' && dto.status === 'APPROVED') {
        await transaction.character.update({
          where: { id: approval.entityId },
          data: { status: 'ACTIVE' },
        });
        await transaction.characterVersion.updateMany({
          where: { characterId: approval.entityId, version: approval.version },
          data: { approved: true },
        });
      }
      if (approval.entityType === 'SCRIPT' && dto.status === 'APPROVED') {
        const updated = await transaction.script.updateMany({
          where: { id: approval.entityId, ownerId, version: approval.version },
          data: { status: 'APPROVED' },
        });
        if (!updated.count) throw new BadRequestException('This script version is no longer current');
      }
      return reviewed;
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  }

  async scriptVersions(ownerId: string, channelId: string, scriptId: string) {
    await this.ensureOwnedScript(ownerId, channelId, scriptId);
    return this.prisma.scriptVersion.findMany({
      where: { scriptId },
      orderBy: { version: 'desc' },
    });
  }

  private validateRelativeAssetPath(relativePath: string): void {
    if (
      relativePath.startsWith('/') ||
      relativePath.includes('..') ||
      /^[A-Za-z]:/.test(relativePath)
    ) {
      throw new BadRequestException('Reference asset path must remain inside media storage');
    }
  }

  private async validateCharacterIds(ownerId: string, channelId: string, ids: string[]) {
    const count = await this.prisma.character.count({
      where: { ownerId, channelId, id: { in: ids } },
    });
    if (count !== ids.length) {
      throw new BadRequestException('One or more characters do not belong to this channel');
    }
  }

  private async ensureOwnedCharacter(ownerId: string, channelId: string, characterId: string) {
    const character = await this.prisma.character.findFirst({
      where: { id: characterId, ownerId, channelId },
    });
    if (!character) throw new NotFoundException('Character not found');
  }

  private async ensureOwnedScript(ownerId: string, channelId: string, scriptId: string) {
    const script = await this.prisma.script.findFirst({
      where: { id: scriptId, ownerId, channelId },
    });
    if (!script) throw new NotFoundException('Script not found');
  }

  private async ensureChannel(ownerId: string, channelId: string) {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, ownerId },
    });
    if (!channel) throw new NotFoundException('Channel not found');
  }
}
