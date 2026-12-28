import { episodeShot, hasEpisodeVideo, isGuidedEpisode,isClipEngine } from '../episode/episode-shot';
import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException,
  OnModuleDestroy, OnModuleInit, ServiceUnavailableException, Optional,
} from '@nestjs/common';
import { Prisma, WorkflowMode, WorkflowStageName } from '@prisma/client';
import { Job, Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { z } from 'zod';
import { AiService } from '../ai/ai.service';
import { CreativeService } from '../creative/creative.service';
import { isApprovedAsset, isHumanApprovedAsset, isCurrentAsset, sceneRevision } from '../common/production-prerequisites';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { mediaRequirement, requiredMediaKinds } from '../common/visual-story';
import { EditingSnapshotSchema } from '../render/editing';
import { RenderManifestSchema, selectRenderManifest } from '../render/render-manifest';
import { PublicationService } from '../publishing/publication.service';
import { RenderService } from '../render/render.service';
import { canAutoApproveQuality } from '../ai/content-quality';
import { eligibleImportedClips } from './imported-clips';
import { completeWorkflowStage, lockWorkflowClaim, WorkflowClaim } from './workflow-fence';

const QUEUE = 'production-workflow';
const scriptInput = z.object({ topic: z.string().min(3).max(200) });
const storyboardInput = z.object({ scriptId: z.string().uuid(), scriptVersion: z.number().int().positive() });
const mediaInput = storyboardInput.extend({
  scenes: z.array(z.object({ id: z.string().uuid(), revision: z.string().min(1) })).min(1),
  clipSceneIds: z.array(z.string().uuid()).optional(),
  manifest: RenderManifestSchema.optional(),
  aspectRatio: z.enum(['9:16', '16:9']).optional(),
  editing:EditingSnapshotSchema.optional(),
});
const renderOutput = z.object({ renderProjectId: z.string().uuid(), renderJobId: z.string().uuid(),
  manifest: RenderManifestSchema.optional(), aspectRatio: z.enum(['9:16', '16:9']).optional(),editing:EditingSnapshotSchema.optional() });

@Injectable()
export class ProductionWorkflowService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProductionWorkflowService.name);
  private readonly connection: Redis;
  private readonly queue: Queue<{ stageId: string }>;
  private worker?: Worker<{ stageId: string }>;
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly creative: CreativeService,
    private readonly media: MediaService,
    private readonly render: RenderService,
    @Optional() private readonly publication?: PublicationService,
  ) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    this.connection.on('error', (error) => this.logger.error(`Workflow Redis: ${error.message}`));
    this.queue = new Queue(QUEUE, { connection: this.connection });
    this.queue.on('error', (error) => this.logger.error(`Workflow queue: ${error.message}`));
  }

  onModuleInit(): void {
    this.worker = new Worker(QUEUE, (job) => this.execute(job), { connection: this.connection, concurrency: 1 });
    this.worker.on('error', (error) => this.logger.error(`Workflow worker: ${error.message}`));
    this.timer = setInterval(() => this.wake(), 5_000);
    this.wake();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
    await this.worker?.close();
    await this.queue.close();
    await this.connection.quit();
  }

  async latest(ownerId: string, channelId: string, projectId: string) {
    await this.requireProject(ownerId, channelId, projectId);
    return this.prisma.productionWorkflow.findFirst({
      where: { projectId },
      include: { stages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async start(ownerId: string, channelId: string, projectId: string, mode: WorkflowMode = 'HYBRID') {
    try {
      const workflow = await this.prisma.$transaction(async (transaction) => {
        const project = await transaction.videoProject.updateMany({
          where: { id: projectId, ownerId, channelId },
          data: { updatedAt: new Date() },
        });
        if (!project.count) throw new NotFoundException('Video project not found');
        const created = await transaction.productionWorkflow.create({
          data: {
            projectId, mode, status: 'WAITING_MANUAL', currentStage: 'SCRIPT',
            message: 'Start script generation when ready.',
          },
        });
        return this.prepareNext(transaction, created.id, ownerId, channelId, projectId, mode !== 'MANUAL');
      });
      this.wake();
      return workflow;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This project already has an active workflow');
      }
      throw error;
    }
  }

  async resume(ownerId: string, channelId: string, projectId: string, workflowId: string) {
    const result = await this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.productionWorkflow.updateMany({
        where: {
          id: workflowId, projectId, project: { ownerId, channelId },
          status: { in: ['WAITING_APPROVAL', 'WAITING_MANUAL'] },
        },
        data: { updatedAt: new Date() },
      });
      if (!locked.count) throw new ConflictException('Workflow is not waiting to continue');
      const next = await this.prepareNext(transaction, workflowId, ownerId, channelId, projectId, true);
      if (next.status === 'WAITING_APPROVAL') {
        throw new ConflictException(next.message ?? 'Approval is required before continuing');
      }
      return next;
    });
    this.wake();
    return result;
  }

  async cancel(ownerId: string, channelId: string, projectId: string, workflowId: string) {
    return this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.productionWorkflow.updateMany({
        where: {
          id: workflowId, projectId, project: { ownerId, channelId },
          status: { in: ['ACTIVE', 'WAITING_APPROVAL', 'WAITING_MANUAL'] },
        },
        data: { updatedAt: new Date() },
      });
      if (!locked.count) throw new ConflictException('Workflow is no longer active');
      const running = await transaction.productionWorkflowStage.findFirst({
        where: { workflowId, status: 'RUNNING' }, select: { id: true },
      });
      if (running) throw new ConflictException('A stage is running; wait for it to finish before cancelling');
      await transaction.productionWorkflowStage.updateMany({
        where: { workflowId, status: 'QUEUE_PENDING', attempts: 0 },
        data: { status: 'CANCELLED', completedAt: new Date() },
      });
      return transaction.productionWorkflow.update({
        where: { id: workflowId }, data: { status: 'CANCELLED', message: 'Workflow cancelled.' },
      });
    });
  }

  async recover(ownerId: string, channelId: string, projectId: string, workflowId: string, confirmedStopped: boolean) {
    if (confirmedStopped !== true) throw new BadRequestException('Confirm that the original worker and provider have stopped');
    const workflow = await this.prisma.productionWorkflow.findFirst({
      where: { id: workflowId, projectId, project: { ownerId, channelId }, status: 'ACTIVE' },
      include: { stages: { where: { status: 'RUNNING' } } },
    });
    const stage = workflow?.stages[0];
    if (!stage) throw new ConflictException('No running workflow stage is available for recovery');
    if (this.connection.status !== 'ready') throw new ServiceUnavailableException('Redis is unavailable; recovery was not performed');
    const job = await this.queue.getJob(stage.id);
    const state = job ? await job.getState() : 'missing';
    if (!['missing', 'completed', 'failed'].includes(state)) {
      throw new ConflictException(`Workflow queue entry is ${state}; stop and verify the worker before recovery`);
    }
    return this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.productionWorkflow.updateMany({
        where: { id: workflowId, projectId, project: { ownerId, channelId }, status: 'ACTIVE' },
        data: { updatedAt: new Date() },
      });
      if (!locked.count) throw new ConflictException('Workflow changed during recovery');
      const failed = await transaction.productionWorkflowStage.updateMany({
        where: { id: stage.id, workflowId, status: 'RUNNING', attempts: stage.attempts },
        data: { status: 'FAILED', completedAt: new Date(), errorMessage: 'Marked failed after operator confirmed the original work stopped.' },
      });
      if (!failed.count) throw new ConflictException('Workflow stage changed during recovery');
      await transaction.auditLog.create({
        data: {
          userId: ownerId, action: 'WORKFLOW_STAGE_RECOVERED_AFTER_STOP',
          entityType: 'PRODUCTION_WORKFLOW', entityId: workflowId,
          metadata: { stageId: stage.id, stage: stage.name, attempt: stage.attempts },
        },
      });
      return transaction.productionWorkflow.update({
        where: { id: workflowId },
        data: { status: 'FAILED', message: 'Stage marked failed after operator confirmation. GPU reservations were not cleared.' },
      });
    });
  }

  private async requireProject(ownerId: string, channelId: string, projectId: string): Promise<void> {
    const project = await this.prisma.videoProject.findFirst({ where: { id: projectId, ownerId, channelId }, select: { id: true } });
    if (!project) throw new NotFoundException('Video project not found');
  }

  private async prepareNext(
    transaction: Prisma.TransactionClient, workflowId: string, ownerId: string, channelId: string,
    projectId: string, startStage: boolean,
  ) {
    const workflow = await transaction.productionWorkflow.findUniqueOrThrow({ where: { id: workflowId } });
    if (workflow.currentStage === 'PUBLISHING_UNAVAILABLE' || workflow.currentStage === 'INPUT_CHANGED') {
      throw new ConflictException('This workflow cannot advance automatically; follow its project instructions');
    }
    const project = await transaction.videoProject.findFirst({ where: { id: projectId, ownerId, channelId }, include:{episodePlan:{select:{handoffScriptId:true}},episodeImport:{select:{projectId:true}},channel:{include:{settings:true}}} });
    if (!project) throw new NotFoundException('Video project not found');
    if (!project.scriptId) {
      const studio=(project.channel?.settings?.aiPromptConfig as {productionStudio?:{visualMode?:string}}|null)?.productionStudio;
      if(project.productionMode==='NARRATED_STORY'&&studio?.visualMode==='layered-2d'&&!project.episodePlan)throw new ConflictException('This channel uses layered 2D. Open Guided Episode Studio and approve its plan before production.');
      if(project.episodePlan)throw new ConflictException('Complete the guided episode studio and send its shots to production first');
      if (['PREVIEW_RENDER', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
        return this.handleInvalidRenderInput(transaction, workflowId, ownerId, channelId, workflow.currentStage === 'FINAL_RENDERING');
      }
      if (workflow.currentStage !== 'SCRIPT') {
        return transaction.productionWorkflow.update({
          where: { id: workflowId },
          data: { status: 'FAILED', message: 'The project script is no longer available; inspect the project before restarting.' },
        });
      }
      if (!startStage) return workflow;
      if (project.title.trim().length < 3) throw new BadRequestException('A project title of at least three characters is required to generate a script');
      return this.enqueueStage(transaction, workflowId, 'SCRIPT', { topic: project.title.trim() });
    }
    const script = await transaction.script.findFirst({ where: { id: project.scriptId, ownerId, channelId } });
    if (!script) {
      if (['PREVIEW_RENDER', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
        return this.handleInvalidRenderInput(transaction, workflowId, ownerId, channelId, workflow.currentStage === 'FINAL_RENDERING');
      }
      throw new ConflictException('Project script is unavailable in this channel');
    }
    const guided=isGuidedEpisode(script.content);
    let approval = await transaction.approval.findFirst({
      where: { ownerId, entityId: script.id, entityType: 'SCRIPT', version: script.version, status: 'APPROVED' },
      select: { id: true },
    });
    if (!approval && workflow.mode === 'AUTOMATIC' && workflow.currentStage === 'SCRIPT_REVIEW' && script.status === 'DRAFT') {
      const generatedStage = await transaction.productionWorkflowStage.findUnique({
        where: { workflowId_name: { workflowId, name: 'SCRIPT' } },
      });
      const generated = storyboardInput.safeParse(generatedStage?.output);
      const content = script.content as { qualityWarnings?: unknown[];qualityReview?:unknown };
      if (generated.success && generated.data.scriptId === script.id && generated.data.scriptVersion === script.version &&
          !content?.qualityWarnings?.length && canAutoApproveQuality(content?.qualityReview)) {
        const changed = await transaction.approval.updateMany({
          where: { ownerId, entityId: script.id, entityType: 'SCRIPT', version: script.version, status: 'PENDING' },
          data: { status: 'APPROVED', comments: 'Automatic editorial and structural review; human review skipped', reviewedAt: new Date() },
        });
        if (changed.count) {
          await transaction.script.update({ where: { id: script.id }, data: { status: 'APPROVED' } });
          script.status = 'APPROVED';
          approval = await transaction.approval.findFirst({
            where: { ownerId, entityId: script.id, entityType: 'SCRIPT', version: script.version, status: 'APPROVED' },
            select: { id: true },
          });
        }
      }
    }
    if (script.status !== 'APPROVED' || !approval) {
      if (['PREVIEW_RENDER', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
        return this.handleInvalidRenderInput(transaction, workflowId, ownerId, channelId, workflow.currentStage === 'FINAL_RENDERING');
      }
      if (['MEDIA_REVIEW', 'MEDIA', 'RENDER', 'FINAL_REVIEW'].includes(workflow.currentStage)) {
        return transaction.productionWorkflow.update({
          where: { id: workflowId },
          data: { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: 'The script approval changed; cancel and restart the workflow after review.' },
        });
      }
      return transaction.productionWorkflow.update({
        where: { id: workflowId },
        data: { status: 'WAITING_APPROVAL', currentStage: 'SCRIPT_REVIEW', message: 'Review and approve the script. Automatic approval requires successful editorial checks.' },
      });
    }
    if (['MEDIA', 'MEDIA_REVIEW', 'RENDER', 'PREVIEW_RENDER', 'FINAL_REVIEW', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
      const scenes = await transaction.scriptScene.findMany({
        where: { ownerId, channelId, scriptId: script.id }, orderBy: { sceneNumber: 'asc' },
      });
      if (!scenes.length) {
        if (['PREVIEW_RENDER', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
          return this.handleInvalidRenderInput(transaction, workflowId, ownerId, channelId, workflow.currentStage === 'FINAL_RENDERING', 'The scenes changed');
        }
        return transaction.productionWorkflow.update({
          where: { id: workflowId },
          data: { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: 'The project has no scenes; cancel and restart the workflow after review.' },
        });
      }
      const current = scenes.map(scene => ({ id: scene.id, revision: sceneRevision(scene) }));
      if (['PREVIEW_RENDER', 'FINAL_REVIEW', 'FINAL_RENDERING'].includes(workflow.currentStage)) {
        const final = workflow.currentStage === 'FINAL_RENDERING';
        const stage = await transaction.productionWorkflowStage.findUniqueOrThrow({
          where: { workflowId_name: { workflowId, name: final ? 'FINAL_RENDER' : 'RENDER' } },
        });
        const input = mediaInput.parse(stage.input);
        const output = renderOutput.parse(stage.output);
        const job = await transaction.renderJob.findFirst({
          where: { id: output.renderJobId, projectId: output.renderProjectId, project: { ownerId, channelId, scriptId: script.id } },
          include: { project: { include: { outputs: true, qualityChecks: { orderBy: { createdAt: 'desc' }, take: 1 } } } },
        });
        if (!job) throw new ConflictException('Workflow render is unavailable');
        if (job.status === 'FAILED' || job.status === 'CANCELLED') {
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'FAILED', message: job.errorMessage ?? 'Render did not complete; inspect Render Studio.' },
          });
        }
        if (job.status !== 'COMPLETED') {
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'WAITING_RENDER', message: job.errorMessage ?? `${final ? 'Final' : 'Preview'} render is queued or running.` },
          });
        }
        if (input.scriptId !== script.id || input.scriptVersion !== script.version ||
            JSON.stringify(input.scenes) !== JSON.stringify(current)) {
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: 'The script or scenes changed after rendering; cancel and restart the workflow.' },
          });
        }
        if (job.project.status !== 'READY' || !job.project.qualityChecks[0]?.passed ||
            !job.project.outputs.some(output => output.type === 'MP4')) {
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'FAILED', message: 'Render did not pass its quality checks; inspect Render Studio.' },
          });
        }
        if (!final && (workflow.currentStage === 'FINAL_REVIEW' && startStage || (!guided && workflow.mode === 'AUTOMATIC'))) {
          const assets = await transaction.mediaAsset.findMany({
            where: { ownerId, channelId, scriptId: script.id, status: 'READY', kind: { in: requiredMediaKinds(script.productionMode,hasEpisodeVideo(script.content)?'ltx':undefined) } },
            select: { id: true, sceneId: true, kind: true, relativePath: true, metadata: true },
          });
          try {
            if (!output.manifest || !output.aspectRatio) throw new ConflictException('Preview does not have a frozen asset manifest');
            selectRenderManifest(current, assets, script.version, script.productionMode, output.manifest,script.content);
          } catch (error) {
            return transaction.productionWorkflow.update({
              where: { id: workflowId },
              data: { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED',
                message: (error instanceof Error ? error.message : 'Preview inputs changed') + '; cancel and restart the workflow.' },
            });
          }
          return this.enqueueStage(transaction, workflowId, 'FINAL_RENDER', { ...input, manifest: output.manifest, aspectRatio: output.aspectRatio, ...(output.editing?{editing:output.editing}:{}) });
        }
        if (final && this.publication) {
          return this.enqueueStage(transaction, workflowId, 'SEO', { renderProjectId: output.renderProjectId, scriptVersion: script.version });
        }
        return transaction.productionWorkflow.update({
          where: { id: workflowId },
          data: final
            ? { status: 'COMPLETED', currentStage: 'EXPORT_READY', message: 'Final video passed technical checks and is ready to download. Publishing is not yet available.' }
            : { status: 'WAITING_MANUAL', currentStage: 'FINAL_REVIEW', message: 'Preview is ready. Review it in Render Studio before final production.' },
        });
      }
      if (workflow.currentStage === 'MEDIA_REVIEW' || workflow.currentStage === 'RENDER') {
        const stage = await transaction.productionWorkflowStage.findUniqueOrThrow({
          where: { workflowId_name: { workflowId, name: 'MEDIA' } },
        });
        const input = mediaInput.parse(stage.input);
        if (input.scriptId !== script.id || input.scriptVersion !== script.version ||
            JSON.stringify(input.scenes) !== JSON.stringify(current)) {
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: 'The script or scenes changed; cancel and restart the workflow.' },
          });
        }
        const assets = await transaction.mediaAsset.findMany({
          where: { ownerId, channelId, scriptId: script.id, status: 'READY', kind: { in: requiredMediaKinds(script.productionMode,hasEpisodeVideo(script.content)?'ltx':undefined) } },
          select: { id: true, sceneId: true, kind: true, relativePath: true, metadata: true, providerName: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        if (workflow.mode === 'AUTOMATIC' && !guided) {
          for (const scene of current) for (const kind of requiredMediaKinds(script.productionMode,episodeShot(script.content,scene.id)?.engine)) {
            const asset = assets.find(item => item.sceneId === scene.id && item.kind === kind && item.relativePath &&
              isCurrentAsset(item.metadata, script.version, scene.revision));
            if (!asset || asset.providerName === 'espeak-ng' || isApprovedAsset(asset.metadata, script.version, scene.revision)) continue;
            const report = asset.metadata as {quality?:unknown}|null;
            if (!canAutoApproveQuality(report?.quality)) continue;
            const metadata = asset.metadata as Prisma.JsonObject;
            if (metadata.review && typeof metadata.review === 'object' && !Array.isArray(metadata.review) &&
                metadata.review.status && metadata.review.status !== 'PENDING') continue;
            const approved = { ...metadata, review: { status: 'APPROVED', method: 'automatic-quality-validation', reviewedAt: new Date().toISOString() } };
            await transaction.mediaAsset.update({ where: { id: asset.id }, data: { metadata: approved } });
            asset.metadata = approved;
          }
        }
        let allApproved = current.every(scene => requiredMediaKinds(script.productionMode,episodeShot(script.content,scene.id)?.engine).every(kind =>
          assets.some(asset => asset.sceneId === scene.id && asset.kind === kind && Boolean(asset.relativePath) &&
            (guided?isHumanApprovedAsset:isApprovedAsset)(asset.metadata, script.version, scene.revision)),
        ));
        let dependencyIssue:string|undefined;
        if(allApproved&&guided){
          try{selectRenderManifest(current,assets,script.version,script.productionMode,undefined,script.content);}
          catch(error){allApproved=false;dependencyIssue=error instanceof Error?error.message:'Selected media dependencies changed.';}
        }
        if(!allApproved&&guided&&startStage){
          // A separate durable stage avoids replaying the completed MEDIA queue entry.
          // The owner still reviews all stills and audio; never auto-approve or retry failed clips.
          const clipsStage=await transaction.productionWorkflowStage.findUnique({where:{workflowId_name:{workflowId,name:'CLIPS'}}});
          if(!clipsStage){
            const jobs=await transaction.mediaJob.findMany({where:{ownerId,channelId,scriptId:script.id,jobType:'scene-video'},select:{sceneId:true}});
            const selected=eligibleImportedClips(script.content,script.version,scenes.map(s=>({id:s.id,revision:sceneRevision(s),characterCount:s.characterIds.length})),assets,jobs,this.media.videoConfigured());
            if(selected.length)return this.enqueueStage(transaction,workflowId,'CLIPS',{...input,clipSceneIds:selected});
          }
        }
        if (!allApproved) {
          let message = guided?'Review every current shot image, voice and selected clip manually. Technical checks cannot verify faces, anatomy, Hindi or cinematic motion.':'Review and approve the current ' + mediaRequirement(script.productionMode) + ' for every scene. Automatic approval requires successful quality checks.';
          if (script.productionMode === 'VISUAL_STORY') {
            const jobs = await transaction.mediaJob.findMany({
              where: { ownerId, channelId, scriptId: script.id, jobType: 'scene-video' },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            });
            const latest = jobs.filter((job, index) => jobs.findIndex(other => other.sceneId === job.sceneId) === index);
            message = latest.some(job => ['QUEUE_PENDING', 'RUNNING'].includes(job.status))
              ? 'Local video clips are generating. Wait for the jobs to finish.'
              : latest.some(job => ['FAILED','CANCELLED'].includes(job.status))
                ? 'Video generation failed or was cancelled. Retry a scene or import an MP4.'
                : 'Review generated clips (quality checks must pass for automatic approval), or import an original or authorized MP4 per scene.';
          } else {
            const jobs = await transaction.mediaJob.findMany({
              where: { ownerId, channelId, scriptId: script.id, sceneId: { in: current.map(scene => scene.id) } },
              select: { sceneId: true, jobType: true, status: true },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            });
            const latest = jobs.filter((job, index) => jobs.findIndex(other => other.sceneId === job.sceneId && other.jobType === job.jobType) === index);
            if (latest.some(job => job.status === 'QUEUE_PENDING' || job.status === 'RUNNING')) {
              message = 'Media jobs are queued or generating. Review them in Media Library when ready.';
            } else if (latest.some(job => job.status === 'FAILED' || job.status === 'CANCELLED')) {
              message = 'Some media jobs failed or were cancelled. Inspect their errors and regenerate missing assets from the project.';
            } else if(hasEpisodeVideo(script.content)) {
              message = dependencyIssue??'Approve shot images and voices; generate or import and approve the selected 2D or LTX clips in project media.';
            }
          }
          return transaction.productionWorkflow.update({
            where: { id: workflowId },
            data: { status: 'WAITING_APPROVAL', currentStage: 'MEDIA_REVIEW', message },
          });
        }
        if (startStage) return this.enqueueStage(transaction, workflowId, 'RENDER', input);
        return transaction.productionWorkflow.update({
          where: { id: workflowId },
          data: { status: 'WAITING_MANUAL', currentStage: 'RENDER', message: 'Media is approved. Start the preview render when ready.' },
        });
      }
      if (!startStage) return workflow;
      return this.enqueueStage(transaction, workflowId, 'MEDIA', { scriptId: script.id, scriptVersion: script.version, scenes: current });
    }
    if (!startStage) {
      return transaction.productionWorkflow.update({
        where: { id: workflowId },
        data: { status: 'WAITING_MANUAL', currentStage: 'STORYBOARD', message: 'Start storyboard creation when ready.' },
      });
    }
    return this.enqueueStage(transaction, workflowId, 'STORYBOARD', { scriptId: script.id, scriptVersion: script.version });
  }

  private async enqueueStage(
    transaction: Prisma.TransactionClient, workflowId: string, name: WorkflowStageName, input: Prisma.InputJsonObject,
  ) {
    await transaction.productionWorkflowStage.create({ data: { workflowId, name, input } });
    return transaction.productionWorkflow.update({
      where: { id: workflowId }, data: { status: 'ACTIVE', currentStage: name, message: null },
    });
  }

  private async handleInvalidRenderInput(
    transaction: Prisma.TransactionClient, workflowId: string, ownerId: string, channelId: string,
    final: boolean,
    reason = 'Script approval changed',
  ) {
    const stage = await transaction.productionWorkflowStage.findUniqueOrThrow({
      where: { workflowId_name: { workflowId, name: final ? 'FINAL_RENDER' : 'RENDER' } },
    });
    const output = renderOutput.parse(stage.output);
    const job = await transaction.renderJob.findFirst({
      where: { id: output.renderJobId, projectId: output.renderProjectId, project: { ownerId, channelId } },
    });
    if (!job) throw new ConflictException('Workflow render is unavailable');
    return transaction.productionWorkflow.update({
      where: { id: workflowId },
      data: ['QUEUE_PENDING', 'RUNNING'].includes(job.status)
        ? { status: 'WAITING_RENDER', message: `${reason}. Wait for the render to stop before restarting.` }
        : { status: 'WAITING_MANUAL', currentStage: 'INPUT_CHANGED', message: `${reason}; cancel and restart the workflow.` },
    });
  }

  private wake(): void {
    if (this.stopping || this.running) return;
    this.running = this.scan()
      .catch((error: unknown) => this.logger.error(`Workflow scan: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => { this.running = undefined; });
  }

  private async scan(): Promise<void> {
    const waiting = await this.prisma.productionWorkflow.findMany({
      where: { OR: [
        { status: 'WAITING_APPROVAL' },
        { status: 'WAITING_RENDER' },
        { status: 'WAITING_MANUAL', currentStage: 'MEDIA', mode: { in: ['HYBRID', 'AUTOMATIC'] } },
      ] },
      include: { project: { select: { id: true, ownerId: true, channelId: true } } },
      orderBy: { updatedAt: 'asc' }, take: 25,
    });
    for (const item of waiting) {
      if (this.stopping) return;
      try {
        await this.prisma.$transaction(async (transaction) => {
          const locked = await transaction.productionWorkflow.updateMany({
            where: { id: item.id, status: item.status, currentStage: item.currentStage }, data: { updatedAt: new Date() },
          });
          if (!locked.count) return;
          await this.prepareNext(transaction, item.id, item.project.ownerId, item.project.channelId,
            item.project.id, item.mode !== 'MANUAL');
        });
      } catch (error) {
        this.logger.error(`Workflow approval check ${item.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (this.connection.status !== 'ready') {
      await this.prisma.productionWorkflowStage.updateMany({
        where: { status: 'QUEUE_PENDING', attempts: 0, workflow: { status: 'ACTIVE' } },
        data: { errorMessage: 'Redis is unavailable; workflow dispatch will retry when it reconnects.' },
      });
      return;
    }
    const stages = await this.prisma.productionWorkflowStage.findMany({
      where: { status: 'QUEUE_PENDING', attempts: 0, nextAttemptAt: { lte: new Date() }, workflow: { status: 'ACTIVE' } },
      orderBy: { nextAttemptAt: 'asc' }, take: 25,
    });
    for (const stage of stages) {
      if (this.stopping) return;
      try {
        const existing = await this.queue.getJob(stage.id);
        if (existing && ['failed', 'completed'].includes(await existing.getState())) {
          await this.failQueuedStage(stage.id, stage.workflowId);
          continue;
        }
        if (!existing) await this.queue.add('stage', { stageId: stage.id }, {
          jobId: stage.id, attempts: 1, removeOnComplete: false, removeOnFail: false,
        });
        await this.prisma.productionWorkflowStage.updateMany({
          where: { id: stage.id, status: 'QUEUE_PENDING', attempts: 0 },
          data: { dispatchedAt: new Date(), nextAttemptAt: new Date(Date.now() + 60_000), errorMessage: null },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Workflow dispatch ${stage.id}: ${message}`);
        await this.prisma.productionWorkflowStage.updateMany({
          where: { id: stage.id, status: 'QUEUE_PENDING', attempts: 0 },
          data: { nextAttemptAt: new Date(Date.now() + 10_000), errorMessage: `Queue dispatch delayed: ${message}` },
        });
      }
    }
  }

  private async failQueuedStage(stageId: string, workflowId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.productionWorkflow.updateMany({
        where: { id: workflowId, status: 'ACTIVE' }, data: { updatedAt: new Date() },
      });
      if (!locked.count) return;
      const failed = await transaction.productionWorkflowStage.updateMany({
        where: { id: stageId, workflowId, status: 'QUEUE_PENDING', attempts: 0 },
        data: { status: 'FAILED', completedAt: new Date(), errorMessage: 'Queue entry ended before the stage could start.' },
      });
      if (failed.count) await transaction.productionWorkflow.update({
        where: { id: workflowId }, data: { status: 'FAILED', message: 'Workflow stage could not start; inspect its error.' },
      });
    });
  }

  private async execute(job: Job<{ stageId: string }>): Promise<void> {
    const stage = await this.prisma.productionWorkflowStage.findUnique({
      where: { id: job.data.stageId },
      include: { workflow: { include: { project: true } } },
    });
    if (!stage) return;
    const claimed = await this.prisma.$transaction(async (transaction) => {
      const locked = await transaction.productionWorkflow.updateMany({
        where: { id: stage.workflowId, status: 'ACTIVE', currentStage: stage.name }, data: { updatedAt: new Date() },
      });
      if (!locked.count) return false;
      const updated = await transaction.productionWorkflowStage.updateMany({
        where: { id: stage.id, workflowId: stage.workflowId, status: 'QUEUE_PENDING', attempts: 0 },
        data: { status: 'RUNNING', attempts: { increment: 1 }, startedAt: new Date(), errorMessage: null },
      });
      return updated.count === 1;
    });
    if (!claimed) return;
    const claim = { stageId: stage.id, workflowId: stage.workflowId, attempt: 1 };
    const project = stage.workflow.project;
    try {
      if (stage.name === 'SCRIPT') {
        const input = scriptInput.parse(stage.input);
        await this.ai.generateScript(project.ownerId, project.channelId, { ...input, projectId: project.id }, claim);
      } else {
        if (stage.name === 'SEO') {
          if (!this.publication) throw new Error('Publication module unavailable');
          const input = z.object({ renderProjectId: z.string().uuid(), scriptVersion: z.number().int().positive() }).parse(stage.input);
          await this.publication.prepare(project.ownerId, project.channelId, project.id, input.renderProjectId, input.scriptVersion, claim);
        } else if (stage.name === 'STORYBOARD') {
          const input = storyboardInput.parse(stage.input);
          await this.creative.sceneBreakdown(project.ownerId, project.channelId, input.scriptId, {
            claim, scriptVersion: input.scriptVersion,
          });
        } else if (stage.name === 'MEDIA'||stage.name==='CLIPS') {
          await this.generateMedia(project.ownerId, project.channelId, claim, mediaInput.parse(stage.input),stage.name);
        } else {
          await this.render.enqueueWorkflowRender(project.ownerId, project.channelId, claim, mediaInput.parse(stage.input), stage.name === 'FINAL_RENDER');
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.$transaction(async (transaction) => {
        const locked = await transaction.productionWorkflow.updateMany({
          where: { id: stage.workflowId, status: 'ACTIVE', currentStage: stage.name }, data: { updatedAt: new Date() },
        });
        if (!locked.count) return;
        const failed = await transaction.productionWorkflowStage.updateMany({
          where: { id: stage.id, workflowId: stage.workflowId, status: 'RUNNING', attempts: claim.attempt },
          data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
        });
        if (failed.count) await transaction.productionWorkflow.update({
          where: { id: stage.workflowId }, data: { status: 'FAILED', message: 'Stage failed; inspect the error before restarting.' },
        });
      });
      throw error;
    }
  }

  private async generateMedia(
    ownerId: string, channelId: string, claim: WorkflowClaim, input: z.infer<typeof mediaInput>,stageName:'MEDIA'|'CLIPS'='MEDIA',
  ): Promise<void> {
    const jobs: string[] = [];
    const initial = await this.prisma.script.findFirst({ where: { id: input.scriptId, ownerId, channelId } });
    if (!initial || initial.version !== input.scriptVersion || initial.status !== 'APPROVED') {
      throw new ConflictException('Approved script changed before media preparation');
    }
    for (let index = 0; index < input.scenes.length; index++) {
      const scene = input.scenes[index];
      if(stageName==='CLIPS'&&!input.clipSceneIds?.includes(scene.id))continue;
      await this.prisma.$transaction(transaction => lockWorkflowClaim(transaction, claim, stageName));
      const current = await this.prisma.scriptScene.findFirst({
        where: { id: scene.id, scriptId: input.scriptId, ownerId, channelId },
      });
      if (!current || sceneRevision(current) !== scene.revision) {
        throw new ConflictException('A scene changed during media generation; inspect queued jobs before restarting');
      }
      const assets = await this.prisma.mediaAsset.findMany({
        where: { ownerId, channelId, scriptId: input.scriptId, sceneId: scene.id, status: 'READY' },
        select: { id:true,kind: true, metadata: true, relativePath: true },orderBy:[{createdAt:'desc'},{id:'desc'}],
      });
      const image=assets.find(a=>a.kind==='SCENE_IMAGE'&&a.relativePath&&isHumanApprovedAsset(a.metadata,input.scriptVersion,scene.revision));
      const voice=assets.find(a=>a.kind==='VOICE_AUDIO'&&a.relativePath&&isHumanApprovedAsset(a.metadata,input.scriptVersion,scene.revision));
      const hasCurrent = (kind: 'SCENE_IMAGE' | 'VOICE_AUDIO' | 'SCENE_VIDEO') => assets.some(
        asset => asset.kind === kind && Boolean(asset.relativePath) &&
          isCurrentAsset(asset.metadata, input.scriptVersion, scene.revision)&&
          (kind!=='SCENE_VIDEO'||!asset.metadata||typeof asset.metadata!=='object'||Array.isArray(asset.metadata)||(!asset.metadata.referenceImageAssetId||asset.metadata.referenceImageAssetId===image?.id)&&(!asset.metadata.referenceVoiceAssetId||asset.metadata.referenceVoiceAssetId===voice?.id)),
      );
      const mediaClaim = { ...claim, stageName, scriptVersion: input.scriptVersion, sceneRevision: scene.revision };
      if (initial.productionMode === 'VISUAL_STORY') {
        if (!hasCurrent('SCENE_VIDEO') && this.media.videoConfigured()) {
          const job = await this.media.requestSceneVideo(ownerId, channelId, input.scriptId, scene.id, mediaClaim);
          jobs.push(job.id);
        }
        continue;
      }
      if (stageName==='MEDIA'&&!hasCurrent('VOICE_AUDIO')) {
        const job = await this.media.requestSceneVoice(ownerId, channelId, input.scriptId, scene.id, mediaClaim);
        jobs.push(job.id);
      }
      const shot=episodeShot(initial.content,scene.id),shotEngine=shot?.engine;
      const needsVoice=shotEngine==='layered-2d';
      if((!needsVoice||assets.some(a=>a.kind==='VOICE_AUDIO'&&isHumanApprovedAsset(a.metadata,input.scriptVersion,scene.revision)))&&isClipEngine(shotEngine)&&(shotEngine==='layered-2d'||(current.characterIds.length<=1&&this.media.videoConfigured()))&&!hasCurrent('SCENE_VIDEO')&&assets.some(a=>a.kind==='SCENE_IMAGE'&&isHumanApprovedAsset(a.metadata,input.scriptVersion,scene.revision))){
        const job=await this.media.requestSceneVideo(ownerId,channelId,input.scriptId,scene.id,mediaClaim);jobs.push(job.id);
      }
      if (stageName==='MEDIA'&&!hasCurrent('SCENE_IMAGE') && !(episodeShot(initial.content,scene.id)&&shotEngine!=='layered-2d'&&current.characterIds.length>1)) {
        const job = await this.media.requestSceneImage(ownerId, channelId, input.scriptId, scene.id, undefined, mediaClaim);
        jobs.push(job.id);
      }
      await this.prisma.$transaction(async transaction => {
        await lockWorkflowClaim(transaction, claim, stageName);
        await transaction.productionWorkflowStage.update({
          where: { id: claim.stageId }, data: { progress: Math.floor((index + 1) / input.scenes.length * 90) },
        });
      });
    }
    await this.prisma.$transaction(async transaction => {
      await lockWorkflowClaim(transaction, claim, stageName);
      const script = await transaction.script.findFirst({ where: { id: input.scriptId, ownerId, channelId } });
      const approval = await transaction.approval.findFirst({
        where: { ownerId, entityId: input.scriptId, entityType: 'SCRIPT', version: input.scriptVersion, status: 'APPROVED' },
      });
      const scenes = await transaction.scriptScene.findMany({
        where: { ownerId, channelId, scriptId: input.scriptId }, orderBy: { sceneNumber: 'asc' },
      });
      if (!script || script.status !== 'APPROVED' || script.version !== input.scriptVersion || !approval ||
          JSON.stringify(scenes.map(scene => ({ id: scene.id, revision: sceneRevision(scene) }))) !== JSON.stringify(input.scenes)) {
        throw new ConflictException('The script or scenes changed; inspect queued jobs before restarting');
      }
      await completeWorkflowStage(transaction, claim, stageName, { jobIds: jobs }, {
        status: 'WAITING_APPROVAL', stage: 'MEDIA_REVIEW',
        message: stageName==='CLIPS'?'Animation clips queued after still-image and voice approval. Review the resulting clips.':script.productionMode === 'VISUAL_STORY'
          ? 'Local video requests submitted where configured. Review or import scene clips.'
          : 'Media requests submitted. Review and approve results. For multi-character episode shots, import an approved group image in Media; individual shots can generate automatically.',
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
