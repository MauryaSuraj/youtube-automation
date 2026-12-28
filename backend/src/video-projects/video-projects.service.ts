import { shotTiming } from '../media/shot-timing';
import { parseResearchStrategy } from '../research/content-intelligence';
import { episodeShot, isGuidedEpisode } from '../episode/episode-shot';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { isApprovedAsset, isCurrentAsset, isHumanApprovedAsset, sceneRevision } from '../common/production-prerequisites';
import { VisualStoryboardSchema, mediaRequirement } from '../common/visual-story';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVideoProjectDto, UpdateVideoProjectDto } from './dto/create-video-project.dto';

@Injectable()
export class VideoProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(ownerId: string, channelId: string) {
    await this.ensureChannel(ownerId, channelId);
    const projects = await this.prisma.videoProject.findMany({
      where: { ownerId, channelId },
      include: {
        idea: { select: { id: true, title: true, ownerId: true, channelId: true } },
        calendar: { select: { id: true, title: true, plannedDate: true, timezone: true, ownerId: true, channelId: true } },
        script: { select: { id: true, title: true, status: true, version: true, productionMode: true, ownerId: true, channelId: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return projects.map(({ idea, calendar, script, ...project }) => ({
      ...project,
      idea: idea?.ownerId === ownerId && idea.channelId === channelId ? { id: idea.id, title: idea.title } : null,
      calendar: calendar?.ownerId === ownerId && calendar.channelId === channelId
        ? { id: calendar.id, title: calendar.title, plannedDate: calendar.plannedDate, timezone: calendar.timezone } : null,
      script: script?.ownerId === ownerId && script.channelId === channelId
        ? { id: script.id, title: script.title, status: script.status, version: script.version, productionMode: script.productionMode } : null,
    }));
  }

  async create(ownerId: string, channelId: string, dto: CreateVideoProjectDto) {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Project title cannot be blank');
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const channel = await transaction.channel.findFirst({ where: { id: channelId, ownerId }, select: { id: true } });
        if (!channel) throw new NotFoundException('Channel not found');
        const calendar = dto.calendarId
          ? await transaction.contentCalendar.findFirst({ where: { id: dto.calendarId, ownerId, channelId } })
          : null;
        if (dto.calendarId && !calendar) throw new NotFoundException('Calendar entry not found');
        if (calendar?.ideaId && dto.ideaId && calendar.ideaId !== dto.ideaId) {
          throw new BadRequestException('The calendar entry belongs to a different idea');
        }
        const ideaId = dto.ideaId ?? calendar?.ideaId ?? undefined;
        const idea=ideaId?await transaction.contentIdea.findFirst({where:{id:ideaId,ownerId,channelId},select:{id:true,researchStrategy:true}}):null;
        if(ideaId&&!idea)throw new NotFoundException('Content idea not found');
        const strategy=parseResearchStrategy(idea?.researchStrategy);
        let productionMode = dto.productionMode ?? 'NARRATED_STORY';
        if (dto.scriptId) {
          const script = await transaction.script.findFirst({ where: { id: dto.scriptId, ownerId, channelId }, select: { id: true, productionMode: true } });
          if (!script) throw new NotFoundException('Script not found');
          productionMode = script.productionMode;
        }
        return transaction.videoProject.create({
          data: { ownerId, channelId, title, ideaId, calendarId: dto.calendarId, scriptId: dto.scriptId, productionMode,...(strategy?{researchStrategy:strategy}:{}) },
        });
      });
    } catch (error) {
      this.throwConflict(error);
      throw error;
    }
  }

  async createVisualStoryboard(ownerId: string, channelId: string, projectId: string, storyboard: unknown) {
    const validation = VisualStoryboardSchema.safeParse(storyboard);
    if (!validation.success) throw new BadRequestException(validation.error.issues.map(issue =>
      issue.path.join('.') + ': ' + issue.message).join('; '));
    const story = validation.data;
    return this.prisma.$transaction(async transaction => {
      const locked = await transaction.videoProject.updateMany({
        where: { id: projectId, ownerId, channelId, scriptId: null,episodePlan:{is:null} },
        data: { updatedAt: new Date(),contextVersion:{increment:1} },
      });
      if (!locked.count) throw new ConflictException('Project is unavailable or already has a script');
      const active = await transaction.productionWorkflow.findFirst({
        where: { projectId, status: { in: ['ACTIVE', 'WAITING_APPROVAL', 'WAITING_MANUAL', 'WAITING_RENDER'] } },
      });
      if (active) throw new ConflictException('Cancel the active workflow before importing a storyboard');
      const channel = await transaction.channel.findFirst({ where: { id: channelId, ownerId } });
      if (!channel) throw new NotFoundException('Channel not found');
      const content = {
        title: story.title, summary: story.summary, language: channel.language,
        scenes: story.scenes.map((scene, index) => ({ ...scene, sceneNumber: index + 1, narration: '' })),
      };
      const script = await transaction.script.create({
        data: {
          ownerId, channelId, title: story.title, language: channel.language,
          productionMode: 'VISUAL_STORY', status: 'DRAFT', version: 1,
          modelName: 'manual-storyboard', content,
        },
      });
      await transaction.scriptVersion.create({ data: {
        scriptId: script.id, version: 1, modelName: 'manual-storyboard', content,
      } });
      await transaction.approval.create({ data: {
        ownerId, entityId: script.id, entityType: 'SCRIPT', status: 'PENDING', version: 1,
      } });
      await transaction.videoProject.update({ where: { id: projectId }, data: { scriptId: script.id, productionMode: 'VISUAL_STORY' } });
      return script;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async attachScript(ownerId: string, channelId: string, projectId: string, scriptId: string) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const project = await transaction.videoProject.findFirst({ where: { id: projectId, ownerId, channelId }, include:{episodePlan:{select:{handoffScriptId:true}}} });
        if (!project) throw new NotFoundException('Video project not found');
        if (project.scriptId === scriptId) return project;
        if(project.episodePlan)throw new ConflictException('Complete the guided episode studio before attaching a script');
        if (project.scriptId) throw new ConflictException('This project already has a script');
        const script = await transaction.script.findFirst({ where: { id: scriptId, ownerId, channelId }, select: { id: true, productionMode: true } });
        if (!script) throw new NotFoundException('Script not found');
        const updated = await transaction.videoProject.updateMany({
          where: { id: projectId, ownerId, channelId, scriptId: null },
          data: { scriptId, productionMode: script.productionMode },
        });
        if (!updated.count) {
          const current = await transaction.videoProject.findFirst({ where: { id: projectId, ownerId, channelId } });
          if (current?.scriptId === scriptId) return current;
          throw new ConflictException('Project changed; refresh and try again');
        }

        return transaction.videoProject.findUniqueOrThrow({ where: { id: projectId } });
      });
    } catch (error) {
      this.throwConflict(error);
      throw error;
    }
  }

  async update(ownerId: string, channelId: string, projectId: string, dto: UpdateVideoProjectDto) {
    if (dto.title === undefined && dto.ideaId === undefined && dto.calendarId === undefined) {
      throw new BadRequestException('Provide at least one project field to update');
    }
    const title = dto.title?.trim();
    if (dto.title !== undefined && !title) throw new BadRequestException('Project title cannot be blank');
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const locked = await transaction.videoProject.updateMany({
          where: { id: projectId, ownerId, channelId, channel: { ownerId } },
          data: { updatedAt: new Date() },
        });
        if (!locked.count) throw new NotFoundException('Video project not found');
        const project = await transaction.videoProject.findUniqueOrThrow({ where: { id: projectId },include:{episodePlan:{select:{projectId:true}}} });
        const calendarId = dto.calendarId === undefined ? project.calendarId : dto.calendarId;
        const ideaId = dto.ideaId === undefined ? project.ideaId : dto.ideaId;
        const ideaChanged = ideaId !== project.ideaId;
        const calendarChanged = calendarId !== project.calendarId;
        let strategy=undefined as ReturnType<typeof parseResearchStrategy>;
        if (ideaChanged || calendarChanged) {
          const calendar = calendarId
            ? await transaction.contentCalendar.findFirst({ where: { id: calendarId, ownerId, channelId } })
            : null;
          if (calendarId && !calendar) throw new NotFoundException('Calendar entry not found');
          if (calendar?.ideaId && calendar.ideaId !== ideaId) {
            throw new BadRequestException('The calendar entry belongs to a different idea');
          }
          if (ideaId) {
            const idea = await transaction.contentIdea.findFirst({ where: { id: ideaId, ownerId, channelId }, select: { id: true,researchStrategy:true } });
            if (!idea) throw new NotFoundException('Content idea not found');
            strategy=parseResearchStrategy(idea.researchStrategy);
          }
        }
        if (ideaChanged) {
          const workflow = await transaction.productionWorkflow.findFirst({ where: { projectId }, select: { id: true } });
          if (project.scriptId || workflow || project.episodePlan) {
            throw new ConflictException('The idea cannot be changed after an episode, script or workflow has been created');
          }
        }
        return transaction.videoProject.update({
          where: { id: projectId },
          data: {
            ...(title === undefined ? {} : { title }), ideaId, calendarId,
            ...(ideaChanged ? { contextVersion: { increment: 1 },researchStrategy:strategy??Prisma.DbNull } : {}),
          },
        });
      });
    } catch (error) {
      this.throwConflict(error);
      throw error;
    }
  }

  async detail(ownerId: string, channelId: string, projectId: string) {
    const project = await this.prisma.videoProject.findFirst({
      where: { id: projectId, ownerId, channelId, channel: { ownerId } },
      include: {
        channel: { select: { name: true, contentFormat: true } },
        episodePlan: { select: { handoffScriptId:true } },
        calendar: { select: { id: true, title: true, plannedDate: true, timezone: true, ownerId: true, channelId: true } },
      },
    });
    if (!project) throw new NotFoundException('Video project not found');
    const calendar = project.calendar?.ownerId === ownerId && project.calendar.channelId === channelId
      ? { id: project.calendar.id, title: project.calendar.title, plannedDate: project.calendar.plannedDate, timezone: project.calendar.timezone }
      : null;
    const idea = project.ideaId
      ? await this.prisma.contentIdea.findFirst({
        where: { id: project.ideaId, ownerId, channelId },
        select: {
          id: true, title: true, description: true, rationale: true, researchRunId: true,researchStrategy:true,
          keywords: { select: { id: true, term: true } },
        },
      })
      : null;
    const research = idea?.researchRunId
      ? await this.prisma.researchRun.findFirst({
          where: { id: idea.researchRunId, ownerId, channelId },
          select: {
            id: true, status: true, createdAt: true,
            sources: { select: { id: true, title: true, url: true, snippet: true, verified: true } },
          },
        })
      : null;
    if (!project.scriptId) {
      return { ...project, calendar, idea, research, script: null, stage: 'SCRIPT', blocker: project.episodePlan ? 'Complete the guided episode studio before starting production.' : 'Develop your episode or attach a script to continue.', scenes: [], characters: [], missingCharacterReferences: 0, mediaJobs: [], renders: [] };
    }
    const script = await this.prisma.script.findFirst({
      where: { id: project.scriptId, ownerId, channelId },
      select: { id: true, title: true, status: true, version: true, language: true, content: true, productionMode: true },
    });
    if (!script) throw new ConflictException('Project script is unavailable in this channel');
    const [approval, scenes, assets, mediaJobs, renders] = await Promise.all([
      this.prisma.approval.findFirst({
        where: { ownerId, entityId: script.id, entityType: 'SCRIPT', version: script.version, status: 'APPROVED' },
        select: { id: true },
      }),
      this.prisma.scriptScene.findMany({ where: { ownerId, channelId, scriptId: script.id }, orderBy: { sceneNumber: 'asc' } }),
      this.prisma.mediaAsset.findMany({
        where: { ownerId, channelId, scriptId: script.id, status: 'READY', kind: { in: ['SCENE_IMAGE', 'VOICE_AUDIO', 'SCENE_VIDEO'] } },
        select: { id:true,sceneId: true, kind: true, metadata: true, relativePath: true },
        orderBy:[{createdAt:'desc'},{id:'desc'}],
      }),
      this.prisma.mediaJob.findMany({
        where: { ownerId, channelId, scriptId: script.id },
        select: { id: true, sceneId: true, jobType: true, status: true, progress: true, attempts: true, errorMessage: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      }),
      this.prisma.renderProject.findMany({
        where: { ownerId, channelId, scriptId: script.id },
        select: {
          id: true, title: true, status: true, format: true, errorMessage: true, updatedAt: true,
          renderJobs: {
            select: { id: true, status: true, progress: true, attempts: true, errorMessage: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const sceneStates = scenes.map((scene) => {
      const revision = sceneRevision(scene);
      const currentApproved=(kind:string)=>assets.find(asset=>asset.sceneId===scene.id&&asset.kind===kind&&Boolean(asset.relativePath)&&(isGuidedEpisode(script.content)?isHumanApprovedAsset:isApprovedAsset)(asset.metadata,script.version,revision));
      const image=currentApproved('SCENE_IMAGE'),voice=currentApproved('VOICE_AUDIO');
      const video=assets.find(asset=>{
        const metadata=asset.metadata as {referenceImageAssetId?:string;referenceVoiceAssetId?:string};
        return asset.sceneId===scene.id&&asset.kind==='SCENE_VIDEO'&&Boolean(asset.relativePath)&&(isGuidedEpisode(script.content)?isHumanApprovedAsset:isApprovedAsset)(asset.metadata,script.version,revision)&&
          (!metadata?.referenceImageAssetId||metadata.referenceImageAssetId===image?.id)&&(!metadata?.referenceVoiceAssetId||metadata.referenceVoiceAssetId===voice?.id);
      });
      const voiceDuration=(voice?.metadata as {durationSeconds?:number}|undefined)?.durationSeconds;
      const timing=typeof voiceDuration==='number'&&Number.isFinite(voiceDuration)&&voiceDuration>0?shotTiming(scene.durationSeconds,voiceDuration,episodeShot(script.content,scene.id)?.engine):undefined;
      return {
        id: scene.id, revision, sceneNumber: scene.sceneNumber, title: scene.sceneTitle,
        narration: scene.narration, visualDescription: scene.visualDescription, durationSeconds: scene.durationSeconds,
        characterIds: scene.characterIds, animationDirection: scene.animationDirection,
        shotEngine: episodeShot(script.content,scene.id)?.engine,
        camera: episodeShot(script.content,scene.id)?.layeredPlan?.camera,
        atmosphere: episodeShot(script.content,scene.id)?.layeredPlan?.atmosphere,
        musicMood: episodeShot(script.content,scene.id)?.musicMood,
        quality: assets.filter(a=>a.sceneId===scene.id&&isCurrentAsset(a.metadata,script.version,revision)).flatMap(a=>{
          const q=(a.metadata as {quality?:{decision?:unknown;issues?:unknown}}|null)?.quality;
          if(!q||typeof q.decision!=='string'||!['PASS','FAIL','REVIEW_REQUIRED'].includes(q.decision))return [];
          return [{kind:a.kind,decision:q.decision,issues:Array.isArray(q.issues)?q.issues.filter((x):x is string=>typeof x==='string').slice(0,6):[]}];
        }),
        imageApproved: !!image, voiceApproved: !!voice, videoApproved: !!video,...(timing?{timing}:{}),
      };
    });
    const characterIds = [...new Set(scenes.flatMap(scene => scene.characterIds))];
    const validCharacterIds = characterIds.filter(id => isUUID(id));
    const characters = validCharacterIds.length
      ? await this.prisma.character.findMany({
          where: { id: { in: validCharacterIds }, ownerId, channelId },
          select: { id: true, name: true, status: true },
          orderBy: { name: 'asc' },
        })
      : [];
    const missingCharacterReferences = characterIds.length - characters.length;
    let stage: 'SCRIPT_REVIEW' | 'STORYBOARD' | 'MEDIA_REVIEW' | 'RENDER' = 'RENDER';
    let blocker: string | null = null;
    if (script.status !== 'APPROVED' || !approval) {
      stage = 'SCRIPT_REVIEW';
      blocker = 'Approve the current script version before producing media.';
    } else if (!sceneStates.length) {
      stage = 'STORYBOARD';
      blocker = 'Create scenes from the approved script.';
    } else if (sceneStates.some((scene) => script.productionMode === 'VISUAL_STORY' ? !scene.videoApproved : !scene.imageApproved || !scene.voiceApproved || (['ltx','layered-2d'].includes(scene.shotEngine??'')&&!scene.videoApproved))) {
      stage = 'MEDIA_REVIEW';
      blocker = 'Provide and approve the current ' + mediaRequirement(script.productionMode) + ' for every scene.';
    }
    return { ...project, calendar, idea, research, script, stage, blocker, scenes: sceneStates, characters, missingCharacterReferences, mediaJobs, renders };
  }

  private async ensureChannel(ownerId: string, channelId: string): Promise<void> {
    const channel = await this.prisma.channel.findFirst({ where: { id: channelId, ownerId }, select: { id: true } });
    if (!channel) throw new NotFoundException('Channel not found');
  }

  private throwConflict(error: unknown): void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('The script or calendar entry is already linked to another video project');
    }
  }
}
