import { CHARACTER_VIEW_SETTINGS, CharacterDerivedView, LayeredPoseView, characterPosePng } from './character-view';
import { ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from './providers';
import { prepareVideoWorkflow, VideoWorkflowRequest } from './video-workflow';
import { resolveStorageFile } from '../common/storage-path';
import { MAX_SCENE_VIDEO_BYTES, convertGeneratedWebm, validateSceneVideo } from './scene-video';
import { resolveVideoPreset, VideoPreset } from './video-preset';
import { createHash } from 'node:crypto';
import { GpuExecutionFinishedError, GpuSchedulerService } from '../redis/gpu-scheduler.service';

export const DEFAULT_LAYERED_CHECKPOINT='arthemy-comics-v07baked.safetensors';
export interface ComfyUiConfigurationCheck {
  state: 'checks_passed' | 'blocked' | 'unknown';
  detail: string;
  workflow?: string;
  checkpoint?: string;
  sampler?: string;
}

export class ImageGenerationCancelled extends GpuExecutionFinishedError {
  constructor() {
    super('Image generation was cancelled');
  }
}

@Injectable()
export class ComfyUiImageProvider implements ImageGenerationProvider {
  readonly name = 'comfyui';
  private readonly logger = new Logger(ComfyUiImageProvider.name);

  private positiveTimeout(name: string, fallback: number, minimum: number, maximum: number): number {
    const raw = process.env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      throw new ServiceUnavailableException(name + ' must be an integer between ' + minimum + ' and ' + maximum + ' milliseconds');
    }
    return value;
  }

  /**
   * Retry only idempotent monitoring GETs after an ambiguous network failure.
   * Never retry a prompt submission or cancellation; the original POST may
   * already have reached ComfyUI. Keep the scheduler reservation throughout.
   */
  private async monitorJson<T>(endpoint: string, label: string, deadline: number): Promise<T> {
    const timeout = this.positiveTimeout('COMFYUI_MONITOR_REQUEST_TIMEOUT_MS', 30_000, 1000, 120_000);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new ServiceUnavailableException('ComfyUI ' + label + ': generation monitoring deadline reached; verify provider state');
      try {
        const response = await fetch(this.baseUrl + endpoint, { signal: AbortSignal.timeout(Math.min(timeout, remaining)) });
        if (!response.ok) {
          // An explicit HTTP failure does not establish terminal execution.
          throw new ServiceUnavailableException('ComfyUI ' + label + ' failed (' + response.status + '): ' + await response.text());
        }
        return await response.json() as T;
      } catch (error) {
        if (error instanceof ServiceUnavailableException) throw error;
        // DOMException may come from a different JS realm (fetch/Undici or tests).
        const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
        const reason = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
        const transient = ['TimeoutError', 'AbortError', 'TypeError'].includes(name);
        if (!transient || attempt === 3 || deadline <= Date.now()) {
          throw new ServiceUnavailableException('ComfyUI GET ' + endpoint + ' (' + label + ') failed after ' + attempt + ' attempt(s): ' + reason);
        }
        this.logger.warn('ComfyUI GET ' + endpoint + ' (' + label + ') attempt ' + attempt + ' failed: ' + reason + '; retrying same prompt');
        await new Promise(resolve => setTimeout(resolve, Math.min(attempt * 1000, Math.max(0, deadline - Date.now()))));
      }
    }
    throw new ServiceUnavailableException('ComfyUI ' + label + ' monitoring failed');
  }

  constructor(private readonly gpu: GpuSchedulerService) {}

  private get baseUrl(): string {
    return (process.env.COMFYUI_BASE_URL ?? 'http://127.0.0.1:8188').replace(/\/$/, '');
  }

  async healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }> {
    if ((process.env.COMFYUI_ENABLED ?? 'false').toLowerCase() !== 'true') {
      return { status: 'unhealthy', detail: 'ComfyUI is disabled' };
    }
    try {
      const response = await fetch(`${this.baseUrl}/system_stats`, {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: `ComfyUI returned ${response.status}` };
    } catch (error) {
      return {
        status: 'unhealthy',
        detail: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  private imageWorkflowPath(episodeReference:boolean,view?:CharacterDerivedView,dual=false,fresh=false,layered2d=false,layeredPose?:LayeredPoseView):string|undefined{
    const base=process.env.COMFYUI_WORKFLOW_PATH;
    if(layered2d){
      if(!base)return undefined;
      // Explicit layered graphs; do not reuse a cinematic workflow or silently
      // drop the pose / approved reference when an asset requires one.
      const name=layeredPose?(episodeReference?'layered-2d-character-reference.json':'layered-2d-character.json'):'layered-2d-background.json';
      return path.join(path.dirname(base),name);
    }
    if(view){
      const pose=CHARACTER_VIEW_SETTINGS[view].pose;
      if(dual)return base?path.join(path.dirname(base),'character-dual-pose.json'):undefined;
      const override=pose?process.env.COMFYUI_CHARACTER_POSE_WORKFLOW_PATH:process.env.COMFYUI_CHARACTER_VIEW_WORKFLOW_PATH;
      return override?.trim()||(base?path.join(path.dirname(base),pose?'character-view-pose.json':'character-view-ipadapter.json'):undefined);
    }
    if(fresh&&base)return path.join(path.dirname(base),'episode-reference-ipadapter.json');
    return episodeReference&&base?(process.env.COMFYUI_EPISODE_REFERENCE_WORKFLOW_PATH?.trim()||path.join(path.dirname(base),'episode-reference-img2img.json')):base;
  }

  async configurationCheck(
    connectivity: { status: 'healthy' | 'unhealthy'; detail?: string },
    episodeReference=false,
    characterView?:CharacterDerivedView,
    dual=!!characterView&&characterView!=='front',
    fresh=false,
    layered2d=false,
    layeredPose?:LayeredPoseView,
  ): Promise<ComfyUiConfigurationCheck> {
    if ((process.env.COMFYUI_ENABLED ?? 'false').toLowerCase() !== 'true') {
      return { state: 'blocked', detail: 'ComfyUI is disabled' };
    }
    const workflowPath=this.imageWorkflowPath(episodeReference,characterView,dual,fresh,layered2d,layeredPose);
    if (!workflowPath) return { state: 'blocked', detail: 'COMFYUI_WORKFLOW_PATH is not configured' };

    let prepared: ReturnType<ComfyUiImageProvider['prepareWorkflow']>;
    try {
      const raw = await fs.readFile(workflowPath, 'utf8');
      prepared = this.prepareWorkflow(JSON.parse(raw), { prompt: 'Configuration check',layered2d,layeredPose,referenceFilename:'reference.png',poseFilename:'pose.png',wardrobeFilename:dual?'wardrobe.png':undefined,requireReference:episodeReference||!!characterView,characterView,freshReference:fresh });
      if(episodeReference&&!prepared.settings.referenceConditioning)throw new Error('Episode reference graph does not connect the image to the sampler');
    } catch (error) {
      return {
        state: 'blocked',
        workflow: path.basename(workflowPath),
        detail: `Workflow configuration is invalid: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    const settings = {
      workflow: path.basename(workflowPath),
      checkpoint: String(prepared.settings.checkpoint),
      sampler: String(prepared.settings.sampler),
    };
    if (connectivity.status !== 'healthy') {
      return { ...settings, state: 'unknown', detail: connectivity.detail ?? 'ComfyUI is unreachable' };
    }

    let info: unknown;
    try {
      const response = await fetch(`${this.baseUrl}/object_info`, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) {
        return { ...settings, state: 'unknown', detail: `ComfyUI node information returned ${response.status}` };
      }
      info = await response.json();
    } catch (error) {
      return {
        ...settings, state: 'unknown',
        detail: `Could not inspect ComfyUI nodes: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
      return { ...settings, state: 'unknown', detail: 'ComfyUI returned invalid node information' };
    }
    const nodes = info as Record<string, unknown>;
    const missing = prepared.nodeTypes
      .filter((name) => !Object.prototype.hasOwnProperty.call(nodes, name));
    if (missing.length) {
      return { ...settings, state: 'blocked', detail: `ComfyUI is missing workflow nodes: ${missing.join(', ')}` };
    }
    if (prepared.nodeTypes.some((name) => !nodes[name] || typeof nodes[name] !== 'object' || Array.isArray(nodes[name]))) {
      return { ...settings, state: 'unknown', detail: 'ComfyUI returned invalid workflow node information' };
    }
    const checkpointChoices = this.nodeChoices(nodes.CheckpointLoaderSimple, 'ckpt_name');
    const samplerChoices = this.nodeChoices(nodes.KSampler, 'sampler_name');
    if (!checkpointChoices || !samplerChoices) {
      return { ...settings, state: 'unknown', detail: 'ComfyUI did not provide checkpoint or sampler choices' };
    }
    if (!checkpointChoices.includes(settings.checkpoint)) {
      return { ...settings, state: 'blocked', detail: `Configured checkpoint is not available: ${settings.checkpoint}`+(layered2d?'. Run scripts/setup-layered-2d.ps1 or install an SD 1.5 illustration checkpoint and set COMFYUI_LAYERED_2D_CHECKPOINT.':'') };
    }
    if (!samplerChoices.includes(settings.sampler)) {
      return { ...settings, state: 'blocked', detail: `Configured sampler is not available: ${settings.sampler}` };
    }
    for(const value of Object.values(prepared.workflow)){
      const node=value as {class_type:string;inputs:Record<string,unknown>};
      const name=node.class_type==='CLIPVisionLoader'?'clip_name':node.class_type==='IPAdapterModelLoader'?'ipadapter_file':node.class_type==='ControlNetLoader'?'control_net_name':undefined;
      if(name&&!this.nodeChoices(nodes[node.class_type],name)?.includes(String(node.inputs[name])))return {...settings,state:'blocked',detail:'Missing or unavailable model: '+String(node.inputs[name])};
    }
    return {
      ...settings, state: 'checks_passed',
      detail: 'Required workflow nodes and placeholders, checkpoint and sampler were checked; execution and image quality were not tested',
    };
  }

  private nodeChoices(node: unknown, name: string): string[] | null {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    const input = (node as { input?: unknown }).input;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const required = (input as { required?: unknown }).required;
    if (!required || typeof required !== 'object' || Array.isArray(required)) return null;
    const spec = (required as Record<string, unknown>)[name];
    if (!Array.isArray(spec)) return null;
    const options=spec[0]==='COMBO'&&spec[1]&&typeof spec[1]==='object'?(spec[1] as {options?:unknown}).options:undefined;
    const choices:unknown[]=Array.isArray(spec[0])?spec[0]:Array.isArray(options)?options:[];
    if(!Array.isArray(spec[0])&&!Array.isArray(options))return null;
    if (!choices.every((item): item is string => typeof item === 'string')) return null;
    return choices;
  }

  async recoverGpuReservation(operatorId: string): Promise<{ state: 'released'; providerJobId: string }> {
    return this.gpu.recoverComfyUi(operatorId, this.baseUrl, (promptId) => this.verifyRecovery(promptId));
  }

  async verifyEmptyQueue(): Promise<void> {
    if ((process.env.COMFYUI_ENABLED ?? 'false').toLowerCase() !== 'true') return;
    let queue: unknown;
    try {
      const response = await fetch(`${this.baseUrl}/queue`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`ComfyUI returned ${response.status}`);
      queue = await response.json();
    } catch (error) {
      throw new ServiceUnavailableException(
        `Cannot check ComfyUI; reservation retained: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!queue || typeof queue !== 'object' || Array.isArray(queue)) {
      throw new ConflictException('ComfyUI queue state is invalid; reservation retained');
    }
    const state = queue as { queue_running?: unknown; queue_pending?: unknown };
    if (!Array.isArray(state.queue_running) || !Array.isArray(state.queue_pending)) {
      throw new ConflictException('ComfyUI queue state is invalid; reservation retained');
    }
    if (state.queue_running.length || state.queue_pending.length) {
      throw new ConflictException('ComfyUI still has running or queued work; reservation retained');
    }
  }

  private async verifyRecovery(promptId: string): Promise<void> {
    let history: unknown;
    let queue: unknown;
    try {
      const response = await fetch(`${this.baseUrl}/history/${encodeURIComponent(promptId)}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`ComfyUI history returned ${response.status}`);
      history = await response.json();
      const queueResponse = await fetch(`${this.baseUrl}/queue`, { signal: AbortSignal.timeout(10_000) });
      if (!queueResponse.ok) throw new Error(`ComfyUI queue returned ${queueResponse.status}`);
      queue = await queueResponse.json();
    } catch (error) {
      throw new ServiceUnavailableException(
        `Cannot verify ComfyUI execution; reservation retained: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!history || typeof history !== 'object' || Array.isArray(history) ||
        !queue || typeof queue !== 'object' || Array.isArray(queue)) {
      throw new ConflictException('ComfyUI execution state is invalid; reservation retained');
    }
    const entry = (history as Record<string, unknown>)[promptId];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ConflictException('ComfyUI has no terminal history for this prompt; reservation retained');
    }
    const status = (entry as { status?: unknown }).status;
    if (!status || typeof status !== 'object' || Array.isArray(status)) {
      throw new ConflictException('ComfyUI prompt status is unknown; reservation retained');
    }
    const terminal = status as { status_str?: unknown; completed?: unknown };
    if (!(terminal.status_str === 'error' || (terminal.status_str === 'success' && terminal.completed === true))) {
      throw new ConflictException('ComfyUI has not confirmed terminal execution; reservation retained');
    }
    const state = queue as { queue_running?: unknown; queue_pending?: unknown };
    if (!Array.isArray(state.queue_running) || !Array.isArray(state.queue_pending)) {
      throw new ConflictException('ComfyUI queue state is invalid; reservation retained');
    }
    if (state.queue_running.length || state.queue_pending.length) {
      throw new ConflictException('ComfyUI still has running or queued work; reservation retained');
    }
  }

  async generate(
    request: ImageGenerationRequest,
    isCancellationRequested: () => Promise<boolean> = async () => false,
  ): Promise<ImageGenerationResult> {
    const health = await this.healthCheck();
    if (health.status !== 'healthy') {
      throw new ServiceUnavailableException(health.detail ?? 'ComfyUI unavailable');
    }

    if(request.layered2d){
      const check=await this.configurationCheck(health,!!request.requireReference,undefined,false,!!request.freshReference,true,request.layeredPose);
      if(check.state!=='checks_passed')throw new ServiceUnavailableException('Layered 2D generation setup: '+check.detail);
    }
    const workflowPath = this.imageWorkflowPath(!!request.requireReference, request.characterView,!!request.wardrobeReferencePath,!!request.freshReference,!!request.layered2d,request.layeredPose);
    if (!workflowPath) {
      throw new ServiceUnavailableException(
        'COMFYUI_WORKFLOW_PATH is required to submit a scene image workflow',
      );
    }

    let workflow: Record<string, unknown>;
    let settings: Record<string, string | number | boolean>;
    try {
      const raw = await fs.readFile(workflowPath, 'utf8');
      const preview=this.prepareWorkflow(JSON.parse(raw),{...request,referenceFilename:'reference.png',poseFilename:'pose.png',wardrobeFilename:request.wardrobeReferencePath?'wardrobe.png':undefined});
      let referenceFilename:string|undefined;
      if(request.requireReference&&!preview.settings.referenceConditioning)throw new Error('Episode image workflow must consume the approved reference image');
      if(preview.settings.referenceConditioning){
        const referencePath=request.characterReferencePaths?.[0];
        if(!referencePath)throw new Error('Reference-conditioned workflow requires an approved character reference image');
        const reference=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),referencePath);
        referenceFilename=await this.uploadImage(reference);
      }
      let wardrobeFilename:string|undefined;
      if(request.wardrobeReferencePath){
        const wardrobe=await resolveStorageFile(process.env.MEDIA_STORAGE_PATH??path.resolve(process.cwd(),'../storage'),request.wardrobeReferencePath);
        wardrobeFilename=await this.uploadImage(wardrobe);
      }
      let poseFilename:string|undefined;
      const pose=request.layeredPose??(request.characterView?CHARACTER_VIEW_SETTINGS[request.characterView].pose:undefined);
      if(pose)poseFilename=await this.uploadImageBytes(characterPosePng(pose,request.width??(request.layered2d?512:448),request.height??(request.layered2d?768:672),request.layered2d ? .82 : 1),'.png');
      ({ workflow, settings } = this.prepareWorkflow(JSON.parse(raw), {...request,referenceFilename,poseFilename,wardrobeFilename}));
    } catch (error) {
      throw new ServiceUnavailableException(
        `Unable to load ComfyUI workflow: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    const { submitted, output } = await this.submitWorkflow(workflow, isCancellationRequested);
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = `channels/shared/images/${randomUUID()}.png`;
    const destination = path.resolve(storageRoot, relativePath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, output.bytes);

    return {
      providerName: this.name,
      providerModel: String(settings.checkpoint),
      relativePath,
      mimeType: 'image/png',
      metadata: {
        promptId: submitted.prompt_id,
        workflow: path.basename(workflowPath),
        ...settings,
        referenceConditioning: settings.referenceConditioning === true,
      },
    };
  }

  videoConfigured(requested?: VideoPreset): boolean {
    try { return resolveVideoPreset(requested) !== null; }
    catch { return false; }
  }

  selectedVideoPreset(requested?: VideoPreset): VideoPreset {
    try {
      const preset = resolveVideoPreset(requested);
      if (preset) return preset.mode;
    } catch (error) {
      throw new ServiceUnavailableException(error instanceof Error ? error.message : String(error));
    }
    throw new ServiceUnavailableException('Configure COMFYUI_VIDEO_PRESET or a custom video workflow first');
  }

  async videoConfigurationCheck(requested?: VideoPreset) {
    try {
      const preset = resolveVideoPreset(requested);
      if (!preset) throw new Error('Configure COMFYUI_VIDEO_PRESET=fast or quality, or a custom API-format graph');
      const raw = JSON.parse(await fs.readFile(preset.workflowPath, 'utf8'));
      const prepared = prepareVideoWorkflow(raw, { prompt: 'Configuration check', durationSeconds: 3, imageFilename: 'reference.png' }, preset.environment);
      const check = await fetch(this.baseUrl + '/object_info', { signal: AbortSignal.timeout(5000) });
      if (!check.ok) throw new Error('ComfyUI unavailable');
      const nodes = await check.json() as Record<string, { input?: { required?: Record<string, unknown> } }>;
      const missing = prepared.nodeTypes.filter(name => !nodes[name]);
      if (missing.length) throw new Error('Missing nodes: ' + missing.join(', '));
      if (preset.mode !== 'custom') {
        const fields: Record<string, string> = { CheckpointLoaderSimple: 'ckpt_name', CLIPLoader: 'clip_name', LatentUpscaleModelLoader: 'model_name' };
        for (const node of Object.values(prepared.graph)) {
          const type = node.class_type as string, field = fields[type];
          if (!field) continue;
          const selected = (node.inputs as Record<string, unknown>)[field];
          const entry = nodes[type]?.input?.required?.[field];
          const choices = Array.isArray(entry) && Array.isArray(entry[0]) ? entry[0] :
            Array.isArray(entry) && entry[1] && typeof entry[1] === 'object' ? (entry[1] as { options?: unknown }).options : undefined;
          if (!Array.isArray(choices) || !choices.includes(selected)) throw new Error('Missing or unverified model: ' + String(selected));
        }
      }
      return { state: 'checks_passed', detail: preset.mode === 'custom' ? 'Workflow structure and node types checked; model execution not verified' : 'Workflow structure, nodes and configured LTX models checked; GPU execution and visual quality not verified here',
        preset: preset.mode, ...prepared.settings, ...(preset.mode !== 'custom' ? { outputWidth: prepared.settings.width * preset.outputScale, outputHeight: prepared.settings.height * preset.outputScale } : {}) };
    } catch (error) { return { state: 'blocked', detail: error instanceof Error ? error.message : String(error) }; }
  }

  async generateVideo(request: VideoWorkflowRequest & { initialImagePrompt: string;characterReferencePaths?:string[];videoPreset?:VideoPreset;referenceImagePath?:string;aspectRatio?:'16:9'|'9:16' }, cancelled: () => Promise<boolean>) {
    const preset = resolveVideoPreset(request.videoPreset);
    if (!preset) throw new ServiceUnavailableException('Local video workflow is not configured; import a clip instead');
    if (request.durationSeconds > preset.maxDurationSeconds) throw new Error('Selected video preset supports shots of up to ' + preset.maxDurationSeconds + ' seconds');
    const environment={...preset.environment};
    if(request.aspectRatio==='16:9'&&preset.mode!=='custom'){
      [environment.COMFYUI_VIDEO_WIDTH,environment.COMFYUI_VIDEO_HEIGHT]=[environment.COMFYUI_VIDEO_HEIGHT,environment.COMFYUI_VIDEO_WIDTH];
    }
    const rawText = await fs.readFile(preset.workflowPath, 'utf8');
    const raw = JSON.parse(rawText);
    const check = prepareVideoWorkflow(raw, { ...request, imageFilename: 'reference.png' }, environment);
    const storageRoot = process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    if(request.aspectRatio && !check.settings.referenceConditioning)throw new Error('Cinematic episode clips require an image-to-video workflow');
    if(request.aspectRatio && ((request.aspectRatio==='16:9') !== (check.settings.width>check.settings.height)))throw new Error('The configured video workflow aspect ratio does not match this episode');
    let initialImagePath = check.settings.referenceConditioning ? request.referenceImagePath : undefined;
    let generatedReference = false;
    let imageFilename: string | undefined;
    if (check.settings.referenceConditioning && !initialImagePath) {
      // Keep a higher-resolution reference for pass two rather than encoding a 320px-wide still.
      const image = await this.generate({ prompt: request.initialImagePrompt, negativePrompt: request.negativePrompt,
        width: preset.mode === 'quality' ? 448 : check.settings.width,
        height: preset.mode === 'quality' ? 800 : check.settings.height,
        seed: request.seed,characterReferencePaths:request.characterReferencePaths }, cancelled);
      initialImagePath = path.join(storageRoot, image.relativePath);
      generatedReference = true;
    }
    try {
      if (initialImagePath) imageFilename = await this.uploadImage(initialImagePath);
      const prepared = prepareVideoWorkflow(raw, { ...request, imageFilename }, environment);
      const { submitted, output } = await this.submitWorkflow(prepared.graph, cancelled, true);
      const relativePath = 'generated/videos/' + randomUUID() + '.mp4';
      const destination = path.join(storageRoot, relativePath);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      const webm = output.filename?.toLowerCase().endsWith('.webm') === true;
      const source = webm ? destination + '.webm' : destination;
      await fs.writeFile(source, output.bytes, { flag: 'wx' });
      try {
        const info = webm ? await convertGeneratedWebm(source, destination, request.durationSeconds)
          : await validateSceneVideo(destination, request.durationSeconds);
        if (preset.mode !== 'custom' && (info.width !== prepared.settings.width * preset.outputScale ||
            info.height !== prepared.settings.height * preset.outputScale || Math.abs(info.fps - prepared.settings.fps) > 0.01)) {
          throw new Error('LTX video dimensions or frame rate do not match the selected preset');
        }
        return { relativePath, metadata: { ...prepared.settings, ...info, promptId: submitted.prompt_id!,
          videoPreset: preset.mode, sourceFormat: webm ? 'webm' : 'mp4',
          generationWidth: prepared.settings.width, generationHeight: prepared.settings.height,
          workflowHash: createHash('sha256').update(rawText).digest('hex'),
          sha256: createHash('sha256').update(await fs.readFile(destination)).digest('hex') } };
      } catch (error) {
        await fs.rm(destination, { force: true });
        throw error;
      } finally {
        if (webm) await fs.rm(source, { force: true });
      }
    } finally {
      if (initialImagePath && generatedReference) await fs.rm(initialImagePath, { force: true });
    }
  }

  private async uploadImage(file:string):Promise<string>{
    return this.uploadImageBytes(await fs.readFile(file),path.extname(file).toLowerCase());
  }
  private async uploadImageBytes(bytes:Buffer,ext:string):Promise<string>{
    if(bytes.length>20*1024*1024)throw new Error('Reference image exceeds 20 MB');
    const form=new FormData();
    if(!['.png','.jpg','.jpeg','.webp'].includes(ext))throw new Error('Unsupported reference image format');
    form.append('image',new Blob([new Uint8Array(bytes)],{type:ext==='.png'?'image/png':ext==='.webp'?'image/webp':'image/jpeg'}),randomUUID()+ext);
    form.append('type','input');
    const upload=await fetch(this.baseUrl+'/upload/image',{method:'POST',body:form,signal:AbortSignal.timeout(30_000)});
    if(!upload.ok)throw new ServiceUnavailableException('ComfyUI reference image upload failed');
    const result=await upload.json() as {name?:string;subfolder?:string};
    if(!result.name||/[\\/]/.test(result.name)||result.subfolder)throw new Error('Invalid ComfyUI image upload response');
    return result.name;
  }

  private async submitWorkflow(workflow: Record<string, unknown>, isCancellationRequested: () => Promise<boolean>, video = false) {
    const submitTimeout = this.positiveTimeout('COMFYUI_SUBMIT_TIMEOUT_MS', 90_000, 1000, 180_000);
    const generationTimeout = this.generationTimeout(video);
    this.positiveTimeout('COMFYUI_MONITOR_REQUEST_TIMEOUT_MS', 30_000, 1000, 120_000);
    return this.gpu.runExclusive(async (reservation) => {
      if (await isCancellationRequested()) throw new ImageGenerationCancelled();
      const requestedPromptId = randomUUID();
      await reservation.recordProviderJob(requestedPromptId);
      let submit: Response;
      try {
        submit = await fetch(`${this.baseUrl}/prompt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: workflow, prompt_id: requestedPromptId }),
          signal: AbortSignal.timeout(submitTimeout),
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new ServiceUnavailableException('ComfyUI POST /prompt submission for ' + requestedPromptId + ' failed: ' + reason + '; submission outcome unknown, no automatic resubmission');
      }
      if (!submit.ok) {
        const detail = await submit.text().catch(error => 'Could not read submission response: ' + String(error));
        if ([400, 404, 422].includes(submit.status)) {
          throw new GpuExecutionFinishedError(`ComfyUI rejected prompt (${submit.status}): ${detail}`);
        }
        throw new ServiceUnavailableException(
          `ComfyUI prompt submission failed (${submit.status}): ${detail}`,
        );
      }

      let submitted: { prompt_id?: string };
      try { submitted = await submit.json() as { prompt_id?: string }; }
      catch (error) {
        throw new ServiceUnavailableException('ComfyUI POST /prompt response for ' + requestedPromptId + ' could not be read: ' + String(error) + '; no automatic resubmission');
      }
      if (!submitted || typeof submitted.prompt_id !== 'string' || !submitted.prompt_id.trim()) {
        throw new ServiceUnavailableException('ComfyUI did not return a prompt ID');
      }
      if (submitted.prompt_id !== requestedPromptId) {
        await reservation.recordProviderJob(submitted.prompt_id);
      }

      const output = await this.waitForOutput(submitted.prompt_id, isCancellationRequested, video, generationTimeout);
      return { submitted, output };
    }, 'comfyui', this.baseUrl);
  }

  private prepareWorkflow(raw: unknown, request: ImageGenerationRequest): {
    workflow: Record<string, unknown>;
    settings: Record<string, string | number | boolean>;
    nodeTypes: string[];
  } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Workflow must be a JSON object');
    const workflow = raw as Record<string, unknown>;
    const nodes = Object.entries(workflow).map(([id,value]) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workflow node');
      const node = value as { class_type?: unknown; inputs?: unknown };
      if (typeof node.class_type !== 'string' || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
        throw new Error('Invalid workflow node inputs');
      }
      return { id, type: node.class_type, inputs: node.inputs as Record<string, unknown> };
    });
    const one = (type: string) => {
      const matches = nodes.filter((node) => node.type === type);
      if (matches.length !== 1) throw new Error(`Workflow must contain exactly one ${type} node`);
      return matches[0].inputs;
    };
    const references=nodes.filter(node=>node.type==='LoadImage' && node.inputs.image==='{{reference_image}}');
    if(references.length>1)throw new Error('Reference workflow supports one approved character reference');
    if(references.length){
      if(!request.referenceFilename)throw new Error('Reference filename required');
      references[0].inputs.image=request.referenceFilename;
    }
    const sampler = one('KSampler');
    if(references.length){
      // A LoadImage placeholder alone is not proof of conditioning. Trace actual sampler inputs.
      const byId=new Map(nodes.map(n=>[n.id,n]));
      const visited=new Set<string>();
      const depends=(input:unknown):boolean=>{
        if(!Array.isArray(input)||input.length!==2||typeof input[0]!=='string'||typeof input[1]!=='number')return false;
        const id=input[0];
        if(id===references[0].id)return true;
        if(visited.has(id))return false;
        visited.add(id);
        const node=byId.get(id);
        return !!node&&Object.values(node.inputs).some(depends);
      };
      if(![sampler.model,sampler.latent_image,sampler.positive].some(depends))throw new Error('Reference image is disconnected from the sampler');
    }
    const latentNodes = nodes.filter(node=>node.type==='EmptyLatentImage');
    const scales = nodes.filter(node=>node.type==='ImageScale');
    // img2img uses LoadImage -> ImageScale -> VAEEncode -> KSampler. IPAdapter uses EmptyLatentImage.
    const encoded = nodes.some(node=>node.type==='VAEEncode');
    if (encoded && (references.length!==1 || scales.length!==1 || latentNodes.length!==0)) throw new Error('Invalid img2img reference workflow');
    const latent = encoded ? scales[0].inputs : one('EmptyLatentImage');
    if(encoded && (typeof sampler.denoise!=='number' || sampler.denoise<=0 || sampler.denoise>.65))throw new Error('Reference img2img denoise must be >0 and <=0.65');
    let poseGuided=false;
    let wardrobeConditioned=false;
    if(request.freshReference){
      const adapter=nodes.find(n=>n.type==='IPAdapterAdvanced');
      if(!references.length||encoded||sampler.denoise!==1||!adapter||JSON.stringify(sampler.model)!==JSON.stringify([adapter.id,0])||JSON.stringify(adapter.inputs.image)!==JSON.stringify([references[0].id,0]))throw new Error('Cinematic shot requires a fresh reference adapter graph');
      // Empty/object shots use the location as a soft style/layout reference,
      // not a near-copy of the original establishing image.
      Object.assign(adapter.inputs,request.referenceSubject==='environment'?{weight:.35,end_at:.55}:{weight:.55,end_at:.75});
    }
    let characterReferenceWeight:number|undefined;
    if(request.characterView){
      const view=CHARACTER_VIEW_SETTINGS[request.characterView];
      const adapterNodes=nodes.filter(n=>n.type==='IPAdapterAdvanced');
      const adapter=adapterNodes.find(n=>JSON.stringify(n.inputs.image)===JSON.stringify([references[0]?.id,0]));
      const wardrobes=nodes.filter(n=>n.type==='LoadImage'&&n.inputs.image==='{{wardrobe_image}}');
      const dual=!!request.wardrobeFilename;
      const wardrobeAdapter=adapterNodes.find(n=>n!==adapter);
      const link=(value:unknown,id:string,index=0)=>Array.isArray(value)&&value.length===2&&value[0]===id&&value[1]===index;
      if(encoded||sampler.denoise!==1||latentNodes.length!==1||!link(sampler.latent_image,latentNodes[0].id)||
        references.length!==1||adapterNodes.length!==(dual?2:1)||!adapter||
        !link(sampler.model,dual?wardrobeAdapter?.id??'':adapter.id)||!link(adapter.inputs.image,references[0].id)){
        throw new Error('Character views require a fresh EmptyLatentImage and a connected IPAdapterAdvanced identity reference; img2img cannot change framing reliably');
      }
      // The face-focused adapter avoids treating the entire portrait as the composition target.
      const loader=nodes.find(n=>n.type==='IPAdapterModelLoader'&&link(adapter.inputs.ipadapter,n.id));
      const vision=nodes.find(n=>n.type==='CLIPVisionLoader');
      if(!loader||!vision||!link(adapter.inputs.ipadapter,loader.id)||!link(adapter.inputs.clip_vision,vision.id))throw new Error('Character identity adapter model/vision encoder is disconnected');
      if(!link(adapter.inputs.model,nodes.find(n=>n.type==='CheckpointLoaderSimple')?.id??''))throw new Error('Identity adapter checkpoint disconnected');
      if(dual){
        const wardrobeLoader=nodes.find(n=>n.type==='IPAdapterModelLoader'&&n.inputs.ipadapter_file==='ip-adapter-plus_sd15.safetensors');
        if(wardrobes.length!==1||!wardrobeAdapter||!wardrobeLoader||!link(wardrobeAdapter.inputs.image,wardrobes[0].id)||!link(wardrobeAdapter.inputs.model,adapter.id)||!link(wardrobeAdapter.inputs.ipadapter,wardrobeLoader.id)||!link(wardrobeAdapter.inputs.clip_vision,vision.id))throw new Error('Wardrobe adapter disconnected from identity/sampler');
        wardrobes[0].inputs.image=request.wardrobeFilename;
        Object.assign(wardrobeAdapter.inputs,{weight:(request.characterView==='back'||request.characterView==='pose') ? .62 : .42,start_at:0,end_at:.72});
        wardrobeConditioned=true;
      }else if(wardrobes.length)throw new Error('Wardrobe reference filename required');
      Object.assign(adapter.inputs,{weight:view.weight,start_at:0,end_at:view.endAt});
      characterReferenceWeight=view.weight;
      const poses=nodes.filter(n=>n.type==='LoadImage'&&n.inputs.image==='{{pose_image}}');
      if(view.pose){
        const control=nodes.find(n=>n.type==='ControlNetApplyAdvanced'),controlLoader=nodes.find(n=>n.type==='ControlNetLoader');
        if(poses.length!==1||!request.poseFilename||!control||!controlLoader||
          !link(control.inputs.control_net,controlLoader.id)||!link(control.inputs.image,poses[0].id)||
          !link(sampler.positive,control.id)||!link(sampler.negative,control.id,1))throw new Error('Character body-view pose guide must be connected through ControlNet to both sampler conditionings');
        poses[0].inputs.image=request.poseFilename;
        Object.assign(control.inputs,{strength:view.controlStrength,start_percent:0,end_percent:0.8});
        poseGuided=true;
      }else if(poses.length)throw new Error('Expression/angle graph must not use a body pose placeholder');
    }
    if(request.layeredPose){
      if(!request.layered2d||request.characterView||encoded||sampler.denoise!==1||latentNodes.length!==1)throw new Error('Layered sprites require a dedicated fresh-latent pose workflow');
      const link=(value:unknown,id:string,index=0)=>Array.isArray(value)&&value.length===2&&value[0]===id&&value[1]===index;
      const poses=nodes.filter(n=>n.type==='LoadImage'&&n.inputs.image==='{{pose_image}}');
      const control=nodes.find(n=>n.type==='ControlNetApplyAdvanced'),loader=nodes.find(n=>n.type==='ControlNetLoader');
      const positive=nodes.find(n=>n.type==='CLIPTextEncode'&&n.inputs.text==='{{prompt}}'),negative=nodes.find(n=>n.type==='CLIPTextEncode'&&n.inputs.text==='{{negative_prompt}}');
      const checkpoint=nodes.find(n=>n.type==='CheckpointLoaderSimple');
      if(poses.length!==1||!request.poseFilename||!loader||!control||!positive||!negative||!checkpoint||
        !link(sampler.latent_image,latentNodes[0].id)||!link(control.inputs.control_net,loader.id)||!link(control.inputs.image,poses[0].id)||
        !link(control.inputs.positive,positive.id)||!link(control.inputs.negative,negative.id)||
        !link(sampler.positive,control.id)||!link(sampler.negative,control.id,1)){
        throw new Error('Layered full-body pose guide must be connected through ControlNet to both sampler conditionings');
      }
      if(request.requireReference){
        const adapter=nodes.find(n=>n.type==='IPAdapterAdvanced');
        const adapterLoader=nodes.find(n=>n.type==='IPAdapterModelLoader');
        const vision=nodes.find(n=>n.type==='CLIPVisionLoader');
        if(references.length!==1||!adapter||!adapterLoader||!vision||!link(sampler.model,adapter.id)||!link(adapter.inputs.model,checkpoint.id)||!link(adapter.inputs.image,references[0].id)||!link(adapter.inputs.ipadapter,adapterLoader.id)||!link(adapter.inputs.clip_vision,vision.id))throw new Error('Layered variant requires both the approved identity adapter and a connected body pose');
        Object.assign(adapter.inputs,{weight:.65,end_at:.78});
      }else if(references.length||!link(sampler.model,checkpoint.id)){
        throw new Error('Initial layered sprite must use the illustration checkpoint and an independent pose, not an existing portrait');
      }
      poses[0].inputs.image=request.poseFilename;
      Object.assign(control.inputs,{strength:.95,start_percent:0,end_percent:.85});
      poseGuided=true;
    }else if(request.layered2d&&(request.requireReference||references.length||nodes.some(n=>n.type==='LoadImage'&&n.inputs.image==='{{pose_image}}'))){
      throw new Error('Layered character references require a body pose; use the dedicated character graph');
    }
    const checkpoint = one('CheckpointLoaderSimple');
    const positive = nodes.filter((node) => node.type === 'CLIPTextEncode' && node.inputs.text === '{{prompt}}');
    const negative = nodes.filter((node) => node.type === 'CLIPTextEncode' && node.inputs.text === '{{negative_prompt}}');
    if (positive.length !== 1 || negative.length !== 1) throw new Error('Workflow requires distinct prompt placeholders');
    positive[0].inputs.text = request.prompt;
    negative[0].inputs.text = request.negativePrompt ?? '';
    const width = request.width ?? 768;
    const height = request.height ?? 432;
    const stepOverride=request.layered2d?process.env.COMFYUI_LAYERED_2D_STEPS:process.env.COMFYUI_STEPS;
    const steps = stepOverride?.trim() ? Number(stepOverride) : sampler.steps;
    const seed = request.seed ?? randomInt(0, 2 ** 48 - 1);
    const samplerName = (request.layered2d?undefined:process.env.COMFYUI_SAMPLER?.trim()) || sampler.sampler_name;
    const checkpointName = request.layered2d
      ?process.env.COMFYUI_LAYERED_2D_CHECKPOINT?.trim()||DEFAULT_LAYERED_CHECKPOINT
      :process.env.COMFYUI_CHECKPOINT?.trim()||checkpoint.ckpt_name;
    if(request.layered2d&&checkpointName==='v1-5-pruned-emaonly.safetensors')throw new Error('Select an illustration-trained SD 1.5 checkpoint for Layered 2D; the stock checkpoint is not supported for this art direction');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 ||
        width > 4096 || height > 4096 || width % 8 !== 0 || height % 8 !== 0 ||
        typeof steps !== 'number' || !Number.isInteger(steps) || steps < 1 || steps > 200 ||
        !Number.isSafeInteger(seed) || seed < 0 ||
        typeof samplerName !== 'string' || !samplerName ||
        typeof checkpointName !== 'string' || !checkpointName) {
      throw new Error('Invalid dimensions, seed, steps, sampler, or checkpoint');
    }
    Object.assign(sampler, { seed, steps, sampler_name: samplerName });
    Object.assign(latent, { width, height });
    checkpoint.ckpt_name = checkpointName;
    return {
      workflow,
      settings: { width, height, seed, steps, sampler: samplerName, checkpoint: checkpointName, referenceConditioning:references.length===1, referenceMethod:encoded?'img2img':references.length?'adapter':'none',...(request.characterView?{characterView:request.characterView,poseGuided,wardrobeConditioned,characterReferenceWeight:characterReferenceWeight!}: {}),...(request.layeredPose?{layeredPose:request.layeredPose,poseGuided}: {}) },
      nodeTypes: [...new Set(nodes.map((node) => node.type))],
    };
  }

  private generationTimeout(video: boolean): number {
    return this.positiveTimeout(video ? 'COMFYUI_VIDEO_GENERATION_TIMEOUT_MS' : 'COMFYUI_IMAGE_GENERATION_TIMEOUT_MS',
      video ? 1_800_000 : 600_000, 1000, 3_600_000);
  }

  private async waitForOutput(
    promptId: string,
    isCancellationRequested: () => Promise<boolean> = async () => false,
    video = false,
    timeout = this.generationTimeout(video),
  ): Promise<{ bytes: Buffer; filename?: string }> {
    let cancellationAccepted = false;
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (cancellationAccepted) {
        if (!(await this.isPromptQueued(promptId, deadline))) throw new ImageGenerationCancelled();
      } else if (await isCancellationRequested()) {
        const cancel = await fetch(`${this.baseUrl}/api/jobs/${encodeURIComponent(promptId)}/cancel`, {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
        });
        if (!cancel.ok) {
          throw new ServiceUnavailableException(`ComfyUI cancellation failed (${cancel.status}); execution state is unknown`);
        }
        const result: unknown = await cancel.json();
        if (!result || typeof result !== 'object' || Array.isArray(result) ||
            typeof (result as { cancelled?: unknown }).cancelled !== 'boolean') {
          throw new ServiceUnavailableException('ComfyUI cancellation response is invalid; execution state is unknown');
        }
        cancellationAccepted = (result as { cancelled: boolean }).cancelled;
        if (cancellationAccepted) {
          if (!(await this.isPromptQueued(promptId, deadline))) throw new ImageGenerationCancelled();
          await new Promise((resolve) => setTimeout(resolve, 3000));
          continue;
        }
      }
      {
        const history = await this.monitorJson<Record<string, {
          outputs?: Record<string, Record<string, Array<{ filename: string; subfolder?: string; type?: string }>>>;
          status?: { status_str?: string; completed?: boolean; messages?: unknown };
        }>>('/history/' + encodeURIComponent(promptId), 'history request for prompt ' + promptId, deadline);
        const promptHistory = history[promptId];
        if (promptHistory?.status?.status_str === 'error') {
          const message = `ComfyUI execution failed: ${JSON.stringify(promptHistory.status.messages ?? [])}`;
          if (!(await this.isPromptQueued(promptId, deadline))) throw new GpuExecutionFinishedError(message);
          // ComfyUI can publish error history just before removing the running prompt.
          // Keep monitoring it rather than abandoning a still-active reservation.
          await new Promise((resolve) => setTimeout(resolve, 3000));
          continue;
        }
        const image = Object.values(promptHistory?.outputs ?? {})
          .flatMap((output) => (video ? ['videos','gifs','images'] : ['images']).flatMap(key=>Array.isArray(output[key])?output[key]:[]))
          .find((item) => item && typeof item.filename === 'string' && item.filename && (!video || /\.(mp4|webm)$/i.test(item.filename)));
        if (promptHistory?.status?.status_str === 'success' &&
            promptHistory.status.completed === true && !(await this.isPromptQueued(promptId, deadline))) {
          // The execution is already terminal and the tracked prompt is no longer in the queue.
          // Missing or failed output downloads cannot make that execution active again.
          if (!image) {
            throw new GpuExecutionFinishedError(video
              ? 'Local video workflow completed without an MP4 or WebM output'
              : 'Local image workflow completed without an image output');
          }
          try {
            const params = new URLSearchParams({
              filename: image.filename,
              subfolder: image.subfolder ?? '',
              type: image.type ?? 'output',
            });
            const download = await fetch(`${this.baseUrl}/view?${params.toString()}`, {
              signal: AbortSignal.timeout(30_000),
            });
            if (!download.ok) throw new Error(`HTTP ${download.status}`);
            if (!video) return { bytes: Buffer.from(await download.arrayBuffer()) };
            const reader = download.body?.getReader();
            if (!reader) throw new Error('Video output has no body');
            const chunks: Buffer[] = [];
            let size = 0;
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              size += chunk.value.byteLength;
              if (size > MAX_SCENE_VIDEO_BYTES) {
                await reader.cancel();
                throw new Error('Generated clip exceeds 50 MB');
              }
              chunks.push(Buffer.from(chunk.value));
            }
            return { bytes: Buffer.concat(chunks), filename: image.filename };
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new GpuExecutionFinishedError(`ComfyUI output download failed after prompt ${promptId} completed: ${reason}`);
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    throw new ServiceUnavailableException('ComfyUI generation monitoring timed out after ' + timeout + ' ms for prompt ' + promptId + '; verify provider state');
  }

  private async isPromptQueued(promptId: string, deadline: number): Promise<boolean> {
    const queue = await this.monitorJson<{ queue_running?: unknown; queue_pending?: unknown }>(
      '/queue', 'queue check for prompt ' + promptId, deadline);
    const valid = (value: unknown): value is Array<[unknown, string, ...unknown[]]> =>
      Array.isArray(value) && value.every((item) => Array.isArray(item) && typeof item[1] === 'string');
    if (!valid(queue.queue_running) || !valid(queue.queue_pending)) {
      throw new ServiceUnavailableException('ComfyUI queue status is invalid');
    }
    return [...queue.queue_running, ...queue.queue_pending].some((item) => item[1] === promptId);
  }
}
