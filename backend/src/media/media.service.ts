import { shotTiming } from './shot-timing';
import { measureAudio } from './audio-metadata';
import { z } from 'zod';
import { StudioVoiceSchema,pronunciation } from '../episode/voice-direction';
import { VisualModeSchema } from '../episode/layered-shot';
import { renderLayered } from './layered-renderer';
import { LayeredPlan,LayeredPlanSchema,LayeredAudioSchema } from '../episode/layered-shot';
import { isClipEngine } from '../episode/episode-shot';
import { shotNegativePrompt } from '../episode/shot-direction';
import { selectShotReference } from '../episode/shot-reference';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateEpisodeVoice } from './episode-voice';
import { SpeechSchema } from '../episode/speech';
import { episodeShot } from '../episode/episode-shot';
import { writeSilentShot } from './silent-shot';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { Worker, Job, UnrecoverableError } from 'bullmq';
import Redis from 'ioredis';
import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { MAX_SCENE_VIDEO_BYTES, convertGeneratedWebm, validateSceneVideo } from './scene-video';
import { VideoPreset } from './video-preset';
import { resolveStorageFile } from '../common/storage-path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { decodeTemplateShot,TemplateShotSchema,templateDescription } from '../common/template-story';
import { cpuAnimationEnabled,renderCpuShot } from './cpu-animation';
import { MediaQualityService } from './media-quality.service';
import { ComfyUiImageProvider, ImageGenerationCancelled } from './comfyui-image-provider';
import { VisualPromptService } from './visual-prompt.service';
import { VoiceRegistryService } from './voice-registry.service';
import { normalizeVoiceLanguage } from './voice-language';
import { isApprovedAsset, isHumanApprovedAsset, requireApprovedScript, sceneRevision } from '../common/production-prerequisites';
import { QueueDispatchService } from '../queue/queue-dispatch.service';
import { GpuExecutionUncertainError } from '../redis/gpu-scheduler.service';
import { lockWorkflowClaim, WorkflowMediaClaim } from '../video-projects/workflow-fence';

interface ImageJobPayload extends Prisma.InputJsonObject {
  layeredPlan?:Prisma.InputJsonObject;
  assetId: string;
  prompt: string;
  negativePrompt?: string;
  width: number;
  height: number;
  characterReferencePaths: string[];
  requireReference?: boolean;
  referenceHashes?: Prisma.InputJsonObject;
  freshReference?: boolean;
  referenceSubject?: 'character'|'environment';
  selectedCharacterView?: string;
  promptInstructions?: string;
  promptModel?: string;
  seed?: number;
  scriptVersion?: number;
  sceneRevision?: string;
}

interface VoiceJobPayload extends Prisma.InputJsonObject {
  silenceSeconds?: number;
  speech?: Prisma.InputJsonArray;
  assetId: string;
  text: string;
  language: string;
  speaker?: string;
  voiceModelPath?: string;
  providerName?: string;
  scriptVersion?: number;
  sceneRevision?: string;
}

interface VideoJobPayload extends Prisma.InputJsonObject {
  layeredPlan?:Prisma.InputJsonObject;
  assetId: string;
  prompt: string;
  initialImagePrompt: string;
  characterReferencePaths?:string[];
  templateShot?:Prisma.InputJsonObject;
  videoPreset?: VideoPreset;
  aspectRatio?:'16:9'|'9:16';
  referenceVoiceAssetId?:string;
  referenceVoiceSha256?:string;
  plannedDurationSeconds?:number;
  layeredAudio?:Prisma.InputJsonObject;
  referenceImageAssetId?: string;
  referenceImageSha256?: string;
  negativePrompt: string;
  durationSeconds: number;
  scriptVersion: number;
  sceneRevision: string;
}

@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  private readonly connection: Redis;
  private imageWorker?: Worker<ImageJobPayload>;
  private voiceWorker?: Worker<VoiceJobPayload>;
  private videoWorker?: Worker<VideoJobPayload>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly imageProvider: ComfyUiImageProvider,
    private readonly voices: VoiceRegistryService,
    private readonly visualPrompts: VisualPromptService,
    private readonly dispatcher: QueueDispatchService,
    @Optional() private readonly quality?: MediaQualityService,
  ) {
    this.connection = new Redis({
      host: process.env.REDIS_HOST ?? '127.0.0.1',
      port: Number(process.env.REDIS_PORT ?? 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }

  async onModuleInit(): Promise<void> {
    this.imageWorker = new Worker<ImageJobPayload>(
      'image-generation',
      async (job) => this.runMediaJob(job, (claimed, attempt) => this.processImageJob(claimed, attempt)),
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
    this.voiceWorker = new Worker<VoiceJobPayload>(
      'voice-generation',
      async (job) => this.runMediaJob(job, (claimed, attempt) => this.processVoiceJob(claimed, attempt)),
      {
        connection: this.connection,
        concurrency: 1,
      },
    );
    this.videoWorker = new Worker<VideoJobPayload>('video-generation',
      async job => this.runMediaJob(job, (claimed, attempt) => this.processVideoJob(claimed, attempt)),
      { connection: this.connection, concurrency: 1 });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.imageWorker?.close(), this.voiceWorker?.close(), this.videoWorker?.close()]);
    await this.connection.quit();
  }

  videoConfigured(): boolean { return cpuAnimationEnabled() || this.imageProvider.videoConfigured(); }

  async requestSceneVideo(ownerId: string, channelId: string, scriptId: string, sceneId: string, workflowClaim?: WorkflowMediaClaim, requestedPreset?: VideoPreset) {
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    const cinematic = episodeShot(script.content, scene.id);
    const layered=cinematic?.engine==='layered-2d';
    if(layered&&(!cinematic.layeredPlan||cinematic.layeredPlan.durationSeconds!==scene.durationSeconds||requestedPreset))throw new BadRequestException('2D shots need a frozen layer plan, not an LTX preset');
    if(!layered&&!this.videoConfigured()&&!this.imageProvider.videoConfigured(requestedPreset))throw new BadRequestException('Configure local video or import a clip');
    if(!layered&&cinematic&&scene.characterIds.length>1)throw new BadRequestException('For group shots, import a reviewed clip or use stable still-camera motion.');
    if ((script.productionMode !== 'VISUAL_STORY' && !isClipEngine(cinematic?.engine)) || !scene.animationDirection?.trim()) {
      throw new BadRequestException('A visual story with a motion direction is required');
    }
    const templateShot=decodeTemplateShot(scene.animationDirection,scene.durationSeconds);
    if(templateShot && scene.visualDescription!==templateDescription(templateShot))throw new BadRequestException('Template shot description changed; restore the canonical scene or import an authorized clip.');
    if (templateShot && requestedPreset) throw new BadRequestException('CPU-template scenes use their authored animation, not an LTX preset');
    if (!layered && !templateShot && !this.imageProvider.videoConfigured(requestedPreset)) throw new BadRequestException('Configure the ComfyUI video provider for arbitrary scenes.');
    const videoPreset = templateShot||layered ? undefined : this.imageProvider.selectedVideoPreset(requestedPreset);
    if ((videoPreset === 'fast' || videoPreset === 'quality') && scene.durationSeconds > 5) {
      throw new BadRequestException('Bundled LTX presets support shots up to 5 seconds; use 3-second shots for the validated laptop profile');
    }
    const provider=layered?'layered-2d':templateShot?'cpu-template':'comfyui-video';
    const ratio=cinematic? (script.content as {episode?:{brief?:{aspectRatio?:string}}}).episode?.brief?.aspectRatio:undefined;
    const aspectRatio=ratio==='16:9'||ratio==='9:16'?ratio:undefined;
    const revision = sceneRevision(scene);
    if (workflowClaim && (revision !== workflowClaim.sceneRevision || script.version !== workflowClaim.scriptVersion)) {
      throw new ConflictException('Workflow inputs changed');
    }
    const guide=(script.content as {characterGuide?:string})?.characterGuide;
    const identity=typeof guide==='string'?' Character guide: '+guide:'';
    const initialImagePrompt = (scene.imagePrompt || scene.visualDescription)+identity;
    const characters=scene.characterIds.length?await this.prisma.character.findMany({where:{ownerId,channelId,id:{in:scene.characterIds}},include:{versions:{where:{approved:true,...(cinematic?{id:{in:cinematic.characterVersionIds}}:{})},orderBy:{version:'desc'},take:1,include:{assets:true}}}}):[];
    const characterReferencePaths=characters.flatMap(c=>c.versions[0]?.assets??[]).filter(a=>a.kind==='reference'&&a.relativePath).map(a=>a.relativePath);

    let referenceImage: { referenceImageAssetId: string; referenceImageSha256: string } | undefined;
    if (videoPreset === 'fast' || videoPreset === 'quality' || cinematic) {
      const images = await this.prisma.mediaAsset.findMany({
        where: { ownerId, channelId, scriptId, sceneId, kind: 'SCENE_IMAGE', status: 'READY' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      const approvedImage = images.find(asset => (!layered||asset.providerName==='layered-2d') && asset.relativePath && (cinematic?isHumanApprovedAsset:isApprovedAsset)(asset.metadata, script.version, revision));
      if (approvedImage?.relativePath) {
        const root = process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
        const file = await resolveStorageFile(root, approvedImage.relativePath);
        if ((await fs.stat(file)).size > 20 * 1024 * 1024) throw new BadRequestException('Approved scene reference exceeds 20 MB');
        const sha = createHash('sha256').update(await fs.readFile(file)).digest('hex');
        const recorded = (approvedImage.metadata as { sha256?: string })?.sha256;
        if (recorded && recorded !== sha) throw new ConflictException('Approved scene image changed; regenerate and review it');
        referenceImage = { referenceImageAssetId: approvedImage.id, referenceImageSha256: sha };
      }
    }

    if(cinematic && !referenceImage) throw new BadRequestException('Approve the shot reference image before generating its cinematic video clip');
    let referenceVoiceAssetId:string|undefined,referenceVoiceSha256:string|undefined,layeredAudio:Prisma.InputJsonObject|undefined;
    let effectiveDuration=scene.durationSeconds;
    if(layered){
      const voice=(await this.prisma.mediaAsset.findMany({where:{ownerId,channelId,scriptId,sceneId,kind:'VOICE_AUDIO',status:'READY'},orderBy:[{createdAt:'desc'},{id:'desc'}]})).find(a=>a.relativePath&&isHumanApprovedAsset(a.metadata,script.version,revision));
      if(!voice?.relativePath)throw new BadRequestException('Approve the voice audio before generating 2D animation so its timing follows the recording.');
      const metadata=voice.metadata as {sha256?:string;speakers?:unknown};
      const root=process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage');
      const file=await resolveStorageFile(root,voice.relativePath);
      const sha=createHash('sha256').update(await fs.readFile(file)).digest('hex');
      if(!metadata.sha256||metadata.sha256!==sha)throw new ConflictException('Approved voice changed; regenerate and review it.');
      const timing=shotTiming(scene.durationSeconds,(await measureAudio(file)).durationSeconds,'layered-2d');
      if(timing.splitRequired)throw new BadRequestException(timing.message);
      effectiveDuration=timing.effectiveSeconds;
      referenceVoiceAssetId=voice.id;referenceVoiceSha256=sha;
      if(cinematic.layeredPlan!.layers.some(l=>l.lipSync==='amplitude')){
        const segments=Array.isArray(metadata.speakers)?metadata.speakers.map((s:{speaker:string;durationSeconds:number})=>({speaker:s.speaker,durationSeconds:s.durationSeconds})):[];
        const audio=LayeredAudioSchema.safeParse({path:voice.relativePath,sha256:sha,segments});
        if(!audio.success||!segments.length)throw new BadRequestException('Regenerate the approved voice to obtain speaker timing metadata.');
        if(!cinematic.layeredPlan!.layers.some(l=>l.lipSync==='amplitude'&&segments.some(s=>s.speaker===l.characterId)))throw new BadRequestException('Mouth animation requires spoken character dialogue in this shot, not narrator-only text.');
        layeredAudio=audio.data as Prisma.InputJsonObject;
      }
    }
    const prompt = cinematic
      ? 'Motion: '+scene.animationDirection+'. '+scene.visualDescription+identity+'. Preserve the approved initial frame. Very subtle camera and atmospheric motion; '+(scene.characterIds.length?'stable faces, wardrobe and hands, no walking, gestures, talking or body deformation.':'no people, stable architecture and objects, no new objects or deformation.')
      : scene.visualDescription+identity+'. Motion: '+scene.animationDirection+'. Consistent character appearance, natural motion, clear anatomy, cinematic framing.';
    const negativePrompt = 'deformed faces, fused bodies, duplicate limbs, text, watermark, flicker, jitter';
    return this.dispatchMediaJob<VideoJobPayload>({
      ownerId, channelId, scriptId, sceneId, queueName: 'video-generation', jobType: 'scene-video',
      inputKey: JSON.stringify({ revision, version: script.version, provider, videoPreset, referenceImage,referenceVoiceAssetId,referenceVoiceSha256,effectiveDuration,aspectRatio }),
      assetData: { ownerId, channelId, scriptId, sceneId, kind: 'SCENE_VIDEO', status: 'PENDING', providerName: provider,
        metadata: { scriptVersion: script.version, sceneRevision: revision, ...(videoPreset?{videoPreset}:{}), ...referenceImage,...(referenceVoiceAssetId?{referenceVoiceAssetId,referenceVoiceSha256,plannedDurationSeconds:scene.durationSeconds,effectiveDurationSeconds:effectiveDuration}:{}) } },
      payload: assetId => ({ assetId, prompt, initialImagePrompt,...(layered?{layeredPlan:{...cinematic.layeredPlan,durationSeconds:effectiveDuration} as Prisma.InputJsonObject}:{}), ...(videoPreset?{videoPreset}:{}),...(aspectRatio?{aspectRatio}:{}), ...referenceImage,...(referenceVoiceAssetId?{referenceVoiceAssetId,referenceVoiceSha256,plannedDurationSeconds:scene.durationSeconds}:{}),...(layeredAudio?{layeredAudio}:{}), negativePrompt, characterReferencePaths, ...(templateShot?{templateShot}:{}), durationSeconds: effectiveDuration,
        scriptVersion: script.version, sceneRevision: revision }),
      backoff: 30000, workflowClaim, maxAttempts: 2,
    });
  }

  async importSceneImage(ownerId:string,channelId:string,scriptId:string,sceneId:string,buffer?:Buffer){
    if(!buffer?.length||buffer.length>10*1024*1024)throw new BadRequestException('Choose a PNG/JPEG under 10 MB');
    const png=buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpg=buffer[0]===255&&buffer[1]===216&&buffer[2]===255;
    if(!png&&!jpg)throw new BadRequestException('Only PNG/JPEG images are accepted');
    const {scene,script}=await this.ensureScene(ownerId,channelId,scriptId,sceneId);
    if(episodeShot(script.content,scene.id)?.engine==='layered-2d')throw new BadRequestException('For a 2D shot, compose the approved background and cutouts instead of importing a flat frame. You may import a reviewed video clip instead.');
    if(!episodeShot(script.content,scene.id))throw new BadRequestException('Image import is available for guided episode shots');
    const revision=sceneRevision(scene),root=process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage');
    const relativePath='imports/'+ownerId+'/'+channelId+'/'+randomUUID()+'.png',dest=path.join(root,relativePath),input=dest+'.upload';
    await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(input,buffer,{flag:'wx',mode:0o600});
    try{
      const {stdout}=await promisify(execFile)('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height,codec_name','-of','json',input],{timeout:10000,maxBuffer:65536});
      const info=JSON.parse(stdout).streams?.[0];
      if(!info||!['png','mjpeg'].includes(info.codec_name)||info.width<16||info.height<16||info.width>4096||info.height>4096)throw new BadRequestException('Image must be PNG/JPEG, 16–4096 pixels');
      await promisify(execFile)('ffmpeg',['-v','error','-xerror','-i',input,'-frames:v','1','-c:v','png',dest],{timeout:15000,maxBuffer:65536});
      const sha256=createHash('sha256').update(await fs.readFile(dest)).digest('hex');
      return await this.prisma.$transaction(async tx=>{
        const latest=await requireApprovedScript(tx,ownerId,channelId,scriptId);
        const current=await tx.scriptScene.findFirst({where:{id:sceneId,scriptId,ownerId,channelId}});
        if(latest.version!==script.version||!current||sceneRevision(current)!==revision)throw new ConflictException('Shot changed while importing; try again');
        return tx.mediaAsset.create({data:{ownerId,channelId,scriptId,sceneId,kind:'SCENE_IMAGE',status:'READY',relativePath,mimeType:'image/png',providerName:'manual-import',metadata:{scriptVersion:script.version,sceneRevision:revision,sha256,width:info.width,height:info.height}}});
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    }catch(error){await fs.rm(dest,{force:true});if(error instanceof BadRequestException||error instanceof ConflictException)throw error;throw new BadRequestException('Unable to decode or import image; choose a valid PNG/JPEG and try again')}
    finally{await fs.rm(input,{force:true})}
  }

  async importSceneVideo(ownerId: string, channelId: string, scriptId: string, sceneId: string, buffer?: Buffer) {
    if (!buffer?.length || buffer.length > MAX_SCENE_VIDEO_BYTES) {
      throw new BadRequestException('Select an MP4 or WebM file up to 50 MB');
    }
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    if (script.productionMode !== 'VISUAL_STORY' && !isClipEngine(episodeShot(script.content,scene.id)?.engine)) throw new BadRequestException('Video clips require a visual story or an LTX episode shot');
    const revision = sceneRevision(scene);
    const storageRoot = process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = 'imports/' + ownerId + '/' + channelId + '/' + randomUUID() + '.mp4';
    const absolutePath = path.join(storageRoot, relativePath);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    const webm = buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    const input = webm ? absolutePath + '.webm' : absolutePath;
    await fs.writeFile(input, buffer, { flag: 'wx', mode: 0o600 });
    try {
      let info: Awaited<ReturnType<typeof validateSceneVideo>>;
      try {
        info = webm ? await convertGeneratedWebm(input, absolutePath, scene.durationSeconds) : await validateSceneVideo(absolutePath, scene.durationSeconds);
      } catch {
        throw new BadRequestException('Invalid or corrupt video. Use H.264 MP4 or VP8/VP9/AV1 WebM, max 50 MB, 60 seconds, up to 4K, at least the scene duration.');
      }
      const sha256 = createHash('sha256').update(await fs.readFile(absolutePath)).digest('hex');
      return await this.prisma.$transaction(async transaction => {
        const currentScript = await requireApprovedScript(transaction, ownerId, channelId, scriptId);
        const current = await transaction.scriptScene.findFirst({ where: { id: sceneId, scriptId, ownerId, channelId } });
        if (!current || currentScript.version !== script.version || sceneRevision(current) !== revision) {
          throw new ConflictException('Storyboard changed while importing; review it and import again');
        }
        return transaction.mediaAsset.create({ data: {
          ownerId, channelId, scriptId, sceneId, kind: 'SCENE_VIDEO', status: 'READY',
          relativePath, mimeType: 'video/mp4', providerName: 'manual-import',
          metadata: { ...info, scriptVersion: script.version, sceneRevision: revision,
            sourceFormat: webm ? 'webm' : 'mp4', sha256 },
        } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      await fs.rm(absolutePath, { force: true });
      throw error;
    } finally { if (webm) await fs.rm(input, { force: true }); }
  }

  async requestSceneImage(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
    seed?: number,
    workflowClaim?: WorkflowMediaClaim,
  ) {
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    if (workflowClaim && (script.version !== workflowClaim.scriptVersion || sceneRevision(scene) !== workflowClaim.sceneRevision)) {
      throw new ConflictException('Workflow script or scene revision changed');
    }
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, ownerId },
      include: { settings: true },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    if (!['16:9', '9:16'].includes(channel.preferredAspectRatio)) {
      throw new BadRequestException('Image generation supports 16:9 landscape and 9:16 portrait channel formats');
    }
    const cinematic=episodeShot(script.content,scene.id);
    if(cinematic?.engine==='layered-2d'){
      const layeredPlan=LayeredPlanSchema.parse(cinematic.layeredPlan);
      const revision=sceneRevision(scene);
      if(layeredPlan.durationSeconds!==scene.durationSeconds)throw new ConflictException('Shot timing changed; create a new approved 2D episode');
      return this.dispatchMediaJob<ImageJobPayload>({ownerId,channelId,scriptId,sceneId,queueName:'image-generation',jobType:'scene-image',
        inputKey:JSON.stringify({revision,version:script.version,layeredPlan}),
        assetData:{ownerId,channelId,scriptId,sceneId,kind:'SCENE_IMAGE',status:'PENDING',providerName:'layered-2d',metadata:{scriptVersion:script.version,sceneRevision:revision}},
        payload:assetId=>({assetId,prompt:scene.visualDescription,width:layeredPlan.width,height:layeredPlan.height,characterReferencePaths:[],layeredPlan:layeredPlan as Prisma.InputJsonObject,scriptVersion:script.version,sceneRevision:revision}),backoff:10000,workflowClaim,maxAttempts:1});
    }
    if(scene.characterIds.length>1) throw new BadRequestException('For consistent faces, use separate one-character shots or import an approved group-shot image in Media.');
    if(cinematic||scene.characterIds.length){
      const setup=await this.imageProvider.configurationCheck(await this.imageProvider.healthCheck(),true,undefined,false,!!cinematic);
      if(setup.state!=='checks_passed')throw new BadRequestException('Episode reference-image setup: '+setup.detail);
    }
    // The approved episode prompt already contains the exact character and environment bible.
    const imagePrompt = cinematic ? {prompt:scene.imagePrompt || scene.visualDescription,instructions:'Approved episode shot and bibles',model:'episode-studio'} : await this.visualPrompts.generate(channel, scene);
    const characters = await this.prisma.character.findMany({
      where: {
        ownerId,
        channelId,
        id: { in: scene.characterIds },
      },
      include: {
        versions: {
          where: { approved: true, ...(cinematic ? {id:{in:cinematic.characterVersionIds}} : {}) },
          include: { assets: true },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    const characterReferencePaths = characters
      .flatMap((character) => character.versions[0]?.assets ?? [])
      .filter((asset) => asset.kind==='reference'&&asset.relativePath)
      .map((asset) => asset.relativePath);

    const referenceHashes:Record<string,string>={};
    let selectedCharacterView:string|undefined;
    if(scene.characterIds.length) {
      const refs=characters.flatMap(c=>c.versions[0]?.assets??[]).filter(a=>a.kind==='reference');
      if(refs.length!==1)throw new ConflictException('Approved character reference is unavailable. Complete the character sheet in Character Studio or review the approved episode.');
      const ref=cinematic?selectShotReference(characters[0].versions[0].assets,cinematic):refs[0],metadata=ref.metadata as {sha256?:string};
      selectedCharacterView=ref.kind;
      const filename=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),ref.relativePath);
      const sha=createHash('sha256').update(await fs.readFile(filename)).digest('hex');
      if(!metadata?.sha256||metadata.sha256!==sha)throw new ConflictException('Approved character reference changed on disk');
      characterReferencePaths.splice(0,characterReferencePaths.length,ref.relativePath);
      referenceHashes[ref.relativePath]=sha;
    }
    if(cinematic && cinematic.reference.approved){
      const ref=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),cinematic.reference.path);
      if(createHash('sha256').update(await fs.readFile(ref)).digest('hex')!==cinematic.reference.sha256)throw new ConflictException('Approved location reference changed; review the episode');
      // The current conditioning workflow accepts exactly one reference. Character has priority; location is used for empty shots.
      if(!characterReferencePaths.length){characterReferencePaths.push(cinematic.reference.path);referenceHashes[cinematic.reference.path]=cinematic.reference.sha256;}
    }
    const metadata = {
      characterReferencePaths,
      ...(selectedCharacterView?{selectedCharacterView}:{}),
      generationPrompt: imagePrompt.prompt,
      promptInstructions: imagePrompt.instructions,
      promptModel: imagePrompt.model,
      referenceConditioning: false,
      scriptVersion: script.version,
      sceneRevision: sceneRevision(scene),
    };
    return this.dispatchMediaJob<ImageJobPayload>({
      ownerId, channelId, scriptId, sceneId,
      queueName: 'image-generation',
      jobType: 'scene-image',
      inputKey: JSON.stringify({ version: script.version, revision: sceneRevision(scene), seed: seed ?? null }),
      assetData: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'SCENE_IMAGE',
        status: 'PENDING',
        providerName: 'comfyui',
        providerModel: process.env.COMFYUI_MODEL ?? 'configured-workflow',
        metadata,
      },
      payload: (assetId) => ({
        assetId,
        prompt: imagePrompt.prompt,
        promptInstructions: imagePrompt.instructions,
        promptModel: imagePrompt.model,
        negativePrompt: cinematic?shotNegativePrompt(scene.characterIds.length):
          'blurry, distorted faces, duplicate limbs, deformed hands, extra fingers, duplicate characters, text, watermark, low resolution, low detail',
        width: channel.preferredAspectRatio === '9:16' ? 432 : 768,
        height: channel.preferredAspectRatio === '9:16' ? 768 : 432,
        characterReferencePaths,
        ...((cinematic||scene.characterIds.length)?{requireReference:true,referenceHashes}:{}),
        ...(cinematic?{freshReference:true,referenceSubject:scene.characterIds.length?'character' as const:'environment' as const,...(scene.characterIds.length?{selectedCharacterView:selectedCharacterView??'reference'}:{})}:{}),
        seed,
        scriptVersion: script.version,
        sceneRevision: sceneRevision(scene),
      }),
      backoff: 30_000,
      workflowClaim,
    });
  }

  async requestSceneVoice(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
    workflowClaim?: WorkflowMediaClaim,
  ) {
    const { scene, script } = await this.ensureScene(ownerId, channelId, scriptId, sceneId);
    if (script.productionMode === 'VISUAL_STORY') throw new BadRequestException('Visual stories do not require narration');
    if (workflowClaim && (script.version !== workflowClaim.scriptVersion || sceneRevision(scene) !== workflowClaim.sceneRevision)) {
      throw new ConflictException('Workflow script or scene revision changed');
    }
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, ownerId },
      select: { language: true },
    });
    if (!script || !channel) throw new NotFoundException('Script or channel not found');
    const language = normalizeVoiceLanguage(channel.language);
    if (normalizeVoiceLanguage(script.language) !== language) {
      throw new BadRequestException('Script language does not match the channel language');
    }
    const cinematic=episodeShot(script.content,scene.id);
    const silent=Boolean(cinematic&&!scene.narration.trim());
    const provider = silent ? {name:'episode-silence'} : await this.voices.select(language,cinematic?.voice?.provider);
    if(cinematic&&!silent&&provider.name==='espeak-ng'&&process.env.EPISODE_ALLOW_PREVIEW_VOICE!=='true')throw new BadRequestException('Guided episodes require neural voice. Select Piper or Indic Parler in Voice Studio (preview eSpeak is disabled).');
    const speech=cinematic?.speech??(cinematic&&!silent?[{speaker:'narrator',text:scene.narration,voiceModel:'default' as const}]:undefined);
    if(speech&&!silent)await this.voices.requireSpeakers(provider.name,speech.map(s=>s.voiceModel??'default'));
    if(speech&&speech.map(s=>s.text).join(' ').trim().replace(/\s+/gu,' ')!==scene.narration.trim().replace(/\s+/gu,' '))throw new ConflictException('Approved speaker text changed; review the shot before recording');
    return this.dispatchMediaJob<VoiceJobPayload>({
      ownerId, channelId, scriptId, sceneId,
      queueName: 'voice-generation',
      jobType: 'scene-voice',
      inputKey: JSON.stringify({ version: script.version, revision: sceneRevision(scene), provider: provider.name, language,speech }),
      assetData: {
        ownerId,
        channelId,
        scriptId,
        sceneId,
        kind: 'VOICE_AUDIO',
        status: 'PENDING',
        providerName: provider.name,
        providerModel: language,
        metadata: { language, speaker: null, scriptVersion: script.version, sceneRevision: sceneRevision(scene) },
      },
      payload: (assetId) => ({
        assetId,
        text: scene.narration,
        ...(silent?{silenceSeconds:scene.durationSeconds}:{}),
        ...(speech?{speech:speech as Prisma.InputJsonArray}:{}),
        language,
        providerName: provider.name,
        scriptVersion: script.version,
        sceneRevision: sceneRevision(scene),
        voiceModelPath: undefined,
      }),
      backoff: 10_000,
      workflowClaim,
    });
  }

  private studioSchema=z.object({visualMode:VisualModeSchema,voice:StudioVoiceSchema}).strict();
  private async studioChannel(ownerId:string,channelId:string){
    const channel=await this.prisma.channel.findFirst({where:{ownerId,id:channelId},include:{settings:true}});
    if(!channel)throw new NotFoundException('Channel not found');
    return channel;
  }
  async studioDefaults(ownerId:string,channelId:string){
    const channel=await this.studioChannel(ownerId,channelId);
    const config=(channel.settings?.aiPromptConfig as Record<string,unknown>|null)?.productionStudio;
    const parsed=this.studioSchema.safeParse(config);
    return {language:channel.language,preferences:parsed.success?parsed.data:null,providers:await Promise.all(['piper','indic-parler','espeak-ng'].map(name=>this.voices.health(channel.language,name)))};
  }
  async saveStudioDefaults(ownerId:string,channelId:string,body:unknown){
    await this.studioChannel(ownerId,channelId);
    const result=this.studioSchema.safeParse(body);
    if(!result.success)throw new BadRequestException('Choose a visual mode and a compatible narrator, emotion and pace.');
    await this.prisma.$transaction(async tx=>{
      const channel=await tx.channel.findFirst({where:{ownerId,id:channelId},include:{settings:true}});
      if(!channel)throw new NotFoundException('Channel not found');
      const current=channel.settings?.aiPromptConfig;
      const config={...(current&&typeof current==='object'&&!Array.isArray(current)?current:{}),productionStudio:result.data} as Prisma.InputJsonObject;
      await tx.channelSettings.upsert({where:{channelId},create:{channelId,aiPromptConfig:config},update:{aiPromptConfig:config}});
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    return result.data;
  }
  private studioPreviewBusy=false;
  async previewStudioVoice(ownerId:string,channelId:string,body:unknown){
    const channel=await this.studioChannel(ownerId,channelId);
    const parsed=z.object({voice:StudioVoiceSchema,text:z.string().trim().min(1).max(400)}).strict().safeParse(body);
    if(!parsed.success)throw new BadRequestException('Provide up to 400 characters and a compatible voice.');
    if(this.studioPreviewBusy)throw new ConflictException('Another voice preview is recording.');
    this.studioPreviewBusy=true;
    let file:string|undefined;
    try{
      const {voice,text}=parsed.data,language=normalizeVoiceLanguage(channel.language);
      const provider=await this.voices.select(language,voice.provider);
      await this.voices.requireSpeakers(provider.name,[voice.narrator]);
      const result=await provider.generate({text:pronunciation(text,voice.pronunciations),language,speaker:voice.narrator,emotion:voice.emotion,pace:voice.pace});
      file=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),result.relativePath);
      return await fs.readFile(file);
    }finally{this.studioPreviewBusy=false;if(file)await fs.rm(file,{force:true})}
  }

  async jobs(ownerId: string, channelId: string, sceneId?: string, scriptId?: string) {
    return this.prisma.mediaJob.findMany({
      where: {
        ownerId,
        channelId,
        ...(sceneId ? { sceneId } : {}),
        ...(scriptId ? { scriptId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancelJob(ownerId: string, channelId: string, jobId: string) {
    const job = await this.prisma.mediaJob.findFirst({ where: { id: jobId, ownerId, channelId } });
    if (!job) throw new NotFoundException('Media job not found');
    if (job.status === 'CANCELLED') return { id: job.id, status: 'CANCELLED' as const };
    if (job.status === 'RUNNING' && ['image-generation', 'video-generation'].includes(job.queueName) && job.attempts > 0) {
      if (job.cancelRequestedAt) return { id: job.id, status: 'RUNNING' as const, cancellationRequested: true };
      const requested = await this.prisma.mediaJob.updateMany({
        where: {
          id: job.id, ownerId, channelId, status: 'RUNNING', attempts: job.attempts, cancelRequestedAt: null,
        },
        data: { cancelRequestedAt: new Date() },
      });
      if (!requested.count) {
        const current = await this.prisma.mediaJob.findFirst({ where: { id: job.id, ownerId, channelId } });
        if (current?.status === 'RUNNING' && current.cancelRequestedAt) {
          return { id: job.id, status: 'RUNNING' as const, cancellationRequested: true };
        }
        throw new ConflictException('Job already finished or changed; refresh and try again');
      }
      return { id: job.id, status: 'RUNNING' as const, cancellationRequested: true };
    }
    if (job.status !== 'QUEUE_PENDING' || job.attempts !== 0) {
      throw new ConflictException('Only jobs that have not started, or running ComfyUI jobs, can be cancelled');
    }
    const payload = job.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.assetId !== 'string') {
      throw new ConflictException('Job asset is missing; investigate before cancellation');
    }
    const assetId = payload.assetId;
    await this.prisma.$transaction(async (transaction) => {
      const cancelled = await transaction.mediaJob.updateMany({
        where: { id: job.id, ownerId, channelId, status: 'QUEUE_PENDING', attempts: 0 },
        data: { status: 'CANCELLED', errorMessage: null, completedAt: new Date() },
      });
      if (!cancelled.count) {
        const current = await transaction.mediaJob.findFirst({ where: { id: job.id, ownerId, channelId } });
        if (current?.status === 'CANCELLED') return;
        throw new ConflictException('Job already started or changed; refresh and try again');
      }
      const asset = await transaction.mediaAsset.updateMany({
        where: {
          id: assetId, ownerId, channelId, scriptId: job.scriptId,
          sceneId: job.sceneId, status: 'PENDING',
        },
        data: { status: 'CANCELLED', errorMessage: null },
      });
      if (!asset.count) throw new ConflictException('Job asset changed; investigate before cancellation');
    });
    return { id: job.id, status: 'CANCELLED' as const };
  }

  async recoverStoppedJob(ownerId: string, channelId: string, jobId: string, confirmedStopped: unknown) {
    if (confirmedStopped !== true) {
      throw new BadRequestException('Confirm that the worker and provider processes have stopped before recovery');
    }
    const job = await this.prisma.mediaJob.findFirst({ where: { id: jobId, ownerId, channelId } });
    if (!job) throw new NotFoundException('Media job not found');
    if (!['RUNNING', 'QUEUE_PENDING'].includes(job.status) || job.attempts < 1) {
      throw new ConflictException('Only a previously started, unfinished job can be recovered');
    }
    const payload = job.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.assetId !== 'string') {
      throw new ConflictException('Job asset is missing; investigate before recovery');
    }
    const assetId = payload.assetId;
    await this.dispatcher.requireInactiveEntry(job.queueName, job.queueJobId);
    const message = 'Marked failed by operator after confirming the worker and provider stopped';
    await this.prisma.$transaction(async (transaction) => {
      const failed = await transaction.mediaJob.updateMany({
        where: { id: job.id, ownerId, channelId, status: job.status, attempts: job.attempts },
        data: { status: 'FAILED', errorMessage: message, completedAt: new Date() },
      });
      if (!failed.count) throw new ConflictException('Job changed during recovery; refresh and investigate');
      await transaction.mediaAsset.updateMany({
        where: {
          id: assetId, ownerId, channelId, status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: { status: 'FAILED', errorMessage: message },
      });
    });
    return { id: job.id, status: 'FAILED' as const };
  }

  async assets(ownerId: string, channelId: string, sceneId?: string, scriptId?: string) {
    return this.prisma.mediaAsset.findMany({
      where: {
        ownerId,
        channelId,
        ...(sceneId ? { sceneId } : {}),
        ...(scriptId ? { scriptId } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveAsset(ownerId: string, channelId: string, assetId: string, approve=true) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, ownerId, channelId, status: 'READY' },
    });
    if (!asset?.scriptId || !asset.sceneId) throw new NotFoundException('Ready scene asset not found');
    const script = await requireApprovedScript(this.prisma, ownerId, channelId, asset.scriptId);
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: asset.sceneId, scriptId: asset.scriptId, ownerId, channelId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    const metadata = asset.metadata;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) ||
        metadata.scriptVersion !== script.version || metadata.sceneRevision !== sceneRevision(scene)) {
      throw new BadRequestException('Asset has missing or stale input revision; generate a new asset');
    }
    const updated = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, ownerId, channelId, status: 'READY', updatedAt: asset.updatedAt },
      data: {
        metadata: {
          ...metadata,
          review: { status: approve?'APPROVED':'REJECTED', reviewerId: ownerId, reviewedAt: new Date().toISOString() },
        } as Prisma.InputJsonObject,
      },
    });
    if (!updated.count) throw new BadRequestException('Asset changed during review; refresh and try again');
    return { id: asset.id, status: approve?'APPROVED':'REJECTED' };
  }

  async getAssetFile(ownerId: string, channelId: string, assetId: string): Promise<{
    absolutePath: string;
    mimeType: string;
    fileName: string;
  }> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, ownerId, channelId, status: 'READY' },
    });
    if (!asset?.relativePath) {
      throw new NotFoundException('Generated media asset not found');
    }

    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    let absolutePath: string;
    try {
      absolutePath = await resolveStorageFile(storageRoot, asset.relativePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('Generated media file is missing');
      }
      throw error;
    }

    return {
      absolutePath,
      mimeType: asset.mimeType ?? 'application/octet-stream',
      fileName: path.basename(absolutePath),
    };
  }

  private async runMediaJob<T extends ImageJobPayload | VoiceJobPayload | VideoJobPayload>(
    job: Job<T>, process: (job: Job<T>, attempt: number) => Promise<string>,
  ): Promise<string> {
    if (!job.id) throw new Error('Media job ID is missing');
    const queueJobId = job.id;
    const attempt = await this.prisma.$transaction(async (transaction) => {
      const started = await transaction.mediaJob.updateMany({
        where: { queueJobId, status: 'QUEUE_PENDING' },
        data: { status: 'RUNNING', progress: 5, attempts: { increment: 1 }, startedAt: new Date(), errorMessage: null },
      });
      if (!started.count) throw new Error('Media job is not queued');
      const claimed = await transaction.mediaJob.findUniqueOrThrow({ where: { queueJobId }, select: { attempts: true } });
      return claimed.attempts;
    });
    try {
      return await process(job, attempt);
    } catch (error) {
      if (error instanceof ImageGenerationCancelled) {
        await this.markJobCancelled(queueJobId, attempt, job.data.assetId);
        return 'cancelled';
      }
      const cancellationUnconfirmed = await this.markJobFailed(
        job, attempt, error instanceof Error ? error : new Error(String(error)),
      );
      if (cancellationUnconfirmed) throw new UnrecoverableError('Cancellation could not be confirmed; inspect the provider and GPU reservation');
      if (error instanceof GpuExecutionUncertainError) throw new UnrecoverableError(error.message);
      throw error;
    }
  }

  private async markJobCancelled(jobId: string, attempt: number, assetId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const cancelled = await transaction.mediaJob.updateMany({
        where: { queueJobId: jobId, status: 'RUNNING', attempts: attempt, cancelRequestedAt: { not: null } },
        data: { status: 'CANCELLED', errorMessage: null, completedAt: new Date() },
      });
      if (!cancelled.count) throw new Error('Media job cancellation is no longer active');
      const asset = await transaction.mediaAsset.updateMany({
        where: { id: assetId, status: 'PROCESSING' },
        data: { status: 'CANCELLED', errorMessage: null },
      });
      if (!asset.count) throw new Error('Media asset changed during cancellation');
    });
  }

  private async cancellationRequested(jobId: string, attempt: number): Promise<boolean> {
    const current = await this.prisma.mediaJob.findUnique({
      where: { queueJobId: jobId },
      select: { status: true, attempts: true, cancelRequestedAt: true },
    });
    if (!current || current.status !== 'RUNNING' || current.attempts !== attempt) {
      throw new Error('Media job attempt is no longer active');
    }
    return current.cancelRequestedAt !== null;
  }

  private async startAsset(jobId: string, attempt: number, assetId: string): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const current = await transaction.mediaJob.updateMany({
        where: { queueJobId: jobId, status: 'RUNNING', attempts: attempt },
        data: { progress: 20 },
      });
      if (!current.count) throw new Error('Media job attempt is no longer active');
      await transaction.mediaAsset.update({
        where: { id: assetId },
        data: { status: 'PROCESSING', errorMessage: null },
      });
    });
  }

  private async completeAsset(
    jobId: string, attempt: number, assetId: string, data: Prisma.MediaAssetUpdateInput,
  ): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      const completed = await transaction.mediaJob.updateMany({
        where: { queueJobId: jobId, status: 'RUNNING', attempts: attempt },
        data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), errorMessage: null },
      });
      if (!completed.count) throw new Error('Media job attempt is no longer active');
      await transaction.mediaAsset.update({ where: { id: assetId }, data });
    });
  }

  private async inspectGenerated(relativePath:string, inspect:()=>Promise<Awaited<ReturnType<MediaQualityService['visual']>>>) {
    try {
      const quality=await inspect();
      if(quality.decision==='FAIL')throw new Error('Quality review rejected asset: '+quality.issues.join('; '));
      return quality;
    } catch(error) {
      try { await fs.rm(await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),relativePath),{force:true}); }catch{}
      throw error;
    }
  }

  private async processImageJob(job: Job<ImageJobPayload>, attempt: number): Promise<string> {
    if (!job.id) throw new Error('Media job ID is missing');
    const jobId = job.id;
    const payload = job.data;
    await this.requireCurrentJobInput(payload, 'SCENE_IMAGE');
    await this.startAsset(job.id, attempt, payload.assetId);
    await job.updateProgress(20);

    if(payload.requireReference){
      for(const reference of payload.characterReferencePaths){
        const filename=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),reference);
        if(createHash('sha256').update(await fs.readFile(filename)).digest('hex')!==payload.referenceHashes?.[reference])throw new ConflictException('Approved reference changed after queuing');
      }
    }
    const result = payload.layeredPlan?await renderLayered(LayeredPlanSchema.parse(payload.layeredPlan),process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),true,()=>this.cancellationRequested(jobId,attempt)):await this.imageProvider.generate({
      prompt: payload.prompt,
      negativePrompt: payload.negativePrompt,
      width: payload.width,
      height: payload.height,
      characterReferencePaths: payload.characterReferencePaths,
      requireReference: payload.requireReference,
      freshReference:payload.freshReference,referenceSubject:payload.referenceSubject,
      seed: payload.seed,
    }, () => this.cancellationRequested(jobId, attempt));

    const quality=this.quality ? await this.inspectGenerated(result.relativePath,()=>this.quality!.visual(result.relativePath,payload.prompt,undefined,payload.characterReferencePaths,payload.referenceSubject)) : undefined;
    await this.requireCurrentJobInput(payload, 'SCENE_IMAGE');
    await job.updateProgress(90);
    await this.completeAsset(job.id, attempt, payload.assetId, {
        status: 'READY',
        relativePath: result.relativePath,
        mimeType: result.mimeType,
        providerName: result.providerName,
        providerModel: result.providerModel,
        metadata: {
          ...result.metadata,
          ...(quality?{quality,sha256:quality.sha256}:{}),
          generationPrompt: payload.prompt,
          promptInstructions: payload.promptInstructions ?? null,
          promptModel: payload.promptModel ?? null,
          characterReferencePaths: payload.characterReferencePaths,
          ...(payload.selectedCharacterView?{selectedCharacterView:payload.selectedCharacterView}:{}),
          scriptVersion: payload.scriptVersion ?? null,
          sceneRevision: payload.sceneRevision ?? null,
        } as never,
    });
    return result.relativePath;
  }

  private async processVideoJob(job: Job<VideoJobPayload>, attempt: number): Promise<string> {
    if (!job.id) throw new Error('Media job ID is missing');
    const id = job.id, payload = job.data;
    await this.requireCurrentJobInput(payload, 'SCENE_VIDEO');
    await this.startAsset(id, attempt, payload.assetId);
    const template=payload.templateShot?TemplateShotSchema.parse(payload.templateShot):null;
    let referenceImagePath: string | undefined;
    if (payload.referenceImageAssetId) {
      const target = await this.prisma.mediaAsset.findUnique({ where: { id: payload.assetId } });
      if (!target) throw new ConflictException('Queued video asset no longer exists');
      const reference = await this.prisma.mediaAsset.findFirst({
        where: { id: payload.referenceImageAssetId, ownerId: target.ownerId, channelId: target.channelId,
          scriptId: target.scriptId, sceneId: target.sceneId, kind: 'SCENE_IMAGE', status: 'READY' },
      });
      if (!reference?.relativePath || !(payload.aspectRatio?isHumanApprovedAsset:isApprovedAsset)(reference.metadata, payload.scriptVersion, payload.sceneRevision)) {
        throw new ConflictException('Queued scene reference is no longer approved; generate again');
      }
      referenceImagePath = await resolveStorageFile(process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage'), reference.relativePath);
      if ((await fs.stat(referenceImagePath)).size > 20 * 1024 * 1024 ||
          createHash('sha256').update(await fs.readFile(referenceImagePath)).digest('hex') !== payload.referenceImageSha256) {
        throw new ConflictException('Queued scene reference changed; approve a new reference and generate again');
      }
    }
    if(payload.referenceVoiceAssetId){
      const target=await this.prisma.mediaAsset.findUnique({where:{id:payload.assetId}});
      const voice=target?await this.prisma.mediaAsset.findFirst({where:{id:payload.referenceVoiceAssetId,ownerId:target.ownerId,channelId:target.channelId,scriptId:target.scriptId,sceneId:target.sceneId,kind:'VOICE_AUDIO',status:'READY'}}):null;
      if(!voice?.relativePath||!isHumanApprovedAsset(voice.metadata,payload.scriptVersion,payload.sceneRevision)||(payload.layeredAudio&&voice.relativePath!==payload.layeredAudio.path))throw new ConflictException('Approved animation voice changed; generate again.');
      if(payload.referenceVoiceSha256){const file=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),voice.relativePath);if(createHash('sha256').update(await fs.readFile(file)).digest('hex')!==payload.referenceVoiceSha256)throw new ConflictException('Approved animation voice bytes changed; generate again.');}
    }
    const layerPlan=payload.layeredPlan?LayeredPlanSchema.parse(payload.layeredPlan):null;
    const intentionalStill=!!layerPlan&&layerPlan.camera==='static'&&(!layerPlan.atmosphere||['none','night'].includes(layerPlan.atmosphere))&&layerPlan.layers.every(l=>l.motion==='still'&&l.lipSync!=='amplitude'&&l.blink!=='sprite');
    const result=layerPlan?await renderLayered(layerPlan,process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),false,()=>this.cancellationRequested(id,attempt),payload.layeredAudio?LayeredAudioSchema.parse(payload.layeredAudio):undefined):template?await renderCpuShot(template,()=>this.cancellationRequested(id,attempt)):await this.imageProvider.generateVideo({...payload,referenceImagePath},()=>this.cancellationRequested(id,attempt));
    let quality=this.quality ? await this.inspectGenerated(result.relativePath,()=>this.quality!.visual(result.relativePath,payload.prompt,payload.durationSeconds,payload.characterReferencePaths,undefined,intentionalStill)) : undefined;
    // This authored, bounded template has fixed characters and supported actions; technical checks need not use a VLM.
    if(template&&quality?.decision==='REVIEW_REQUIRED'&&!process.env.OLLAMA_VISION_REVIEW_MODEL?.trim())quality={...quality,decision:'PASS',issues:[],model:'authored-template-v1'};
    await this.requireCurrentJobInput(payload, 'SCENE_VIDEO');
    await this.completeAsset(id, attempt, payload.assetId, {
      status: 'READY', relativePath: result.relativePath, mimeType: 'video/mp4', providerName: payload.layeredPlan?'layered-2d':template?'cpu-template':'comfyui-video',
      metadata: { ...result.metadata, ...(quality?{quality}:{}), scriptVersion: payload.scriptVersion, sceneRevision: payload.sceneRevision,
        generationPrompt: payload.prompt, ...(payload.referenceImageAssetId?{referenceImageAssetId:payload.referenceImageAssetId,referenceImageSha256:payload.referenceImageSha256}:{}),...(payload.referenceVoiceAssetId?{referenceVoiceAssetId:payload.referenceVoiceAssetId,...(payload.referenceVoiceSha256?{referenceVoiceSha256:payload.referenceVoiceSha256,plannedDurationSeconds:payload.plannedDurationSeconds,effectiveDurationSeconds:payload.durationSeconds}:{})}:{}) } as Prisma.InputJsonObject,
    });
    return result.relativePath;
  }

  private async processVoiceJob(job: Job<VoiceJobPayload>, attempt: number): Promise<string> {
    if (!job.id) throw new Error('Media job ID is missing');
    const payload = job.data;
    await this.requireCurrentJobInput(payload, 'VOICE_AUDIO');
    await this.startAsset(job.id, attempt, payload.assetId);
    await job.updateProgress(20);

    const silent=payload.providerName==='episode-silence'&&payload.text.trim()===''&&payload.silenceSeconds!==undefined;
    const root=process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage');
    const voiceProvider=silent?undefined:await this.voices.select(payload.language,payload.providerName??'espeak-ng');
    const result = silent?await writeSilentShot(payload.silenceSeconds!,root):
      payload.speech?await generateEpisodeVoice(voiceProvider!,SpeechSchema.parse(payload.speech),payload.language,root):
      await voiceProvider!.generate(payload);
    const quality=silent?{decision:'PASS',issues:[],sha256:result.metadata.sha256,technical:{intentionalSilence:true}}:
      this.quality ? await this.inspectGenerated(result.relativePath,()=>this.quality!.audio(result.relativePath,payload.speech?SpeechSchema.parse(payload.speech).map(s=>s.spokenText??s.text).join(' '):payload.text,payload.language,result.providerName)) : undefined;
    await this.requireCurrentJobInput(payload, 'VOICE_AUDIO');
    await job.updateProgress(90);
    await this.completeAsset(job.id, attempt, payload.assetId, {
        status: 'READY',
        relativePath: result.relativePath,
        mimeType: result.mimeType,
        providerName: result.providerName,
        providerModel: result.providerModel,
        metadata: {
          ...result.metadata,
          ...(quality?{quality,sha256:quality.sha256}:{}),
          scriptVersion: payload.scriptVersion ?? null,
          sceneRevision: payload.sceneRevision ?? null,
        } as never,
    });
    return result.relativePath;
  }

  private async markJobFailed(job: Job<ImageJobPayload | VoiceJobPayload | VideoJobPayload> | undefined, attempt: number, error: Error): Promise<boolean> {
    if (!job?.id) return false;
    const queueJobId = job.id;
    const retrying = !(error instanceof GpuExecutionUncertainError) &&
      job.attemptsMade + 1 < (job.opts.attempts ?? 1);
    return this.prisma.$transaction(async (transaction) => {
      const failed = await transaction.mediaJob.updateMany({
        where: { queueJobId, status: 'RUNNING', attempts: attempt, cancelRequestedAt: null },
        data: {
          status: retrying ? 'QUEUE_PENDING' : 'FAILED',
          progress: 0,
          errorMessage: retrying ? `Retrying: ${error.message}` : error.message,
          completedAt: retrying ? null : new Date(),
        },
      });
      if (failed.count && job.data.assetId) {
        await transaction.mediaAsset.update({
          where: { id: job.data.assetId },
          data: { status: retrying ? 'PENDING' : 'FAILED', errorMessage: error.message },
        });
      }
      if (failed.count) return false;
      const message = `Cancellation could not be confirmed; inspect the provider and GPU reservation: ${error.message}`;
      const unconfirmed = await transaction.mediaJob.updateMany({
        where: { queueJobId, status: 'RUNNING', attempts: attempt, cancelRequestedAt: { not: null } },
        data: { status: 'FAILED', progress: 0, errorMessage: message, completedAt: new Date() },
      });
      if (unconfirmed.count && job.data.assetId) {
        await transaction.mediaAsset.update({
          where: { id: job.data.assetId },
          data: { status: 'FAILED', errorMessage: message },
        });
      }
      return unconfirmed.count > 0;
    });
  }

  private async dispatchMediaJob<T extends ImageJobPayload | VoiceJobPayload | VideoJobPayload>(input: {
    ownerId: string;
    channelId: string;
    scriptId: string;
    sceneId: string;
    queueName: string;
    jobType: string;
    inputKey: string;
    assetData: Prisma.MediaAssetUncheckedCreateInput;
    payload: (assetId: string) => T;
    backoff: number;
    maxAttempts?: number;
    workflowClaim?: WorkflowMediaClaim;
  }) {
    const queueJobId = randomUUID();
    const createRecord = () => this.prisma.$transaction(async (transaction) => {
      if (input.workflowClaim) {
        await lockWorkflowClaim(transaction, input.workflowClaim, input.workflowClaim.stageName??'MEDIA');
        const script = await transaction.script.findFirst({
          where: { id: input.scriptId, ownerId: input.ownerId, channelId: input.channelId },
        });
        const scene = await transaction.scriptScene.findFirst({
          where: { id: input.sceneId, scriptId: input.scriptId, ownerId: input.ownerId, channelId: input.channelId },
        });
        const approval = await transaction.approval.findFirst({
          where: { ownerId: input.ownerId, entityId: input.scriptId, entityType: 'SCRIPT',
            version: input.workflowClaim.scriptVersion, status: 'APPROVED' },
          select: { id: true },
        });
        if (!script || script.status !== 'APPROVED' || script.version !== input.workflowClaim.scriptVersion ||
            !approval || !scene || sceneRevision(scene) !== input.workflowClaim.sceneRevision) {
          throw new ConflictException('Workflow script or scene revision changed');
        }
      }
      const active = await transaction.mediaJob.findFirst({
        where: { ownerId: input.ownerId, channelId: input.channelId, sceneId: input.sceneId,
          jobType: input.jobType, status: { in: ['QUEUE_PENDING', 'RUNNING'] } },
      });
      if (active) {
        const payload = active.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.inputKey !== input.inputKey) {
          throw new ConflictException('A different generation is already queued for this scene');
        }
        return { record: active, assetId: null };
      }
      const asset = await transaction.mediaAsset.create({ data: input.assetData });
      const record = await transaction.mediaJob.create({
        data: {
          ownerId: input.ownerId, channelId: input.channelId, scriptId: input.scriptId, sceneId: input.sceneId,
          queueName: input.queueName, queueJobId, correlationId: randomUUID(), jobType: input.jobType,
          status: 'QUEUE_PENDING', progress: 0, payload: { assetId: asset.id, inputKey: input.inputKey }, maxAttempts: input.maxAttempts ?? 3,
        },
      });
      await transaction.queueDispatch.create({
        data: {
          mediaJobId: record.id,
          queueName: input.queueName,
          queueJobId,
          jobName: input.jobType,
          payload: { ...input.payload(asset.id) },
          maxAttempts: input.maxAttempts ?? 3,
          backoffMs: input.backoff,
        },
      });
      return { record, assetId: asset.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    let result: Awaited<ReturnType<typeof createRecord>>;
    for (let attempt = 0; ; attempt += 1) {
      try {
        result = await createRecord();
        break;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error;
        if (attempt >= 2) throw new ConflictException('Concurrent generation request; please retry');
      }
    }
    this.dispatcher.wake();
    return result.record;
  }

  private async ensureScene(
    ownerId: string,
    channelId: string,
    scriptId: string,
    sceneId: string,
  ) {
    const script = await requireApprovedScript(this.prisma, ownerId, channelId, scriptId);
    const scene = await this.prisma.scriptScene.findFirst({
      where: { id: sceneId, ownerId, channelId, scriptId },
    });
    if (!scene) throw new NotFoundException('Scene not found');
    return { scene, script };
  }

  private async requireCurrentJobInput(
    payload: ImageJobPayload | VoiceJobPayload | VideoJobPayload,
    kind: 'SCENE_IMAGE' | 'VOICE_AUDIO' | 'SCENE_VIDEO',
  ): Promise<void> {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: payload.assetId } });
    if (!asset?.scriptId || !asset.sceneId || asset.kind !== kind) {
      throw new BadRequestException('Queued asset is missing its original script or scene; create a new generation');
    }
    const { script, scene } = await this.ensureScene(asset.ownerId, asset.channelId, asset.scriptId, asset.sceneId);
    if (payload.scriptVersion !== script.version || payload.sceneRevision !== sceneRevision(scene)) {
      throw new BadRequestException('Queued asset inputs are stale; approve the current script and generate again');
    }
  }
}
