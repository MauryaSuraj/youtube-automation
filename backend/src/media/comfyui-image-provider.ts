import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from './providers';
import { GpuSchedulerService } from '../redis/gpu-scheduler.service';

@Injectable()
export class ComfyUiImageProvider implements ImageGenerationProvider {
  readonly name = 'comfyui';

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

  async generate(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const health = await this.healthCheck();
    if (health.status !== 'healthy') {
      throw new ServiceUnavailableException(health.detail ?? 'ComfyUI unavailable');
    }

    const workflowPath = process.env.COMFYUI_WORKFLOW_PATH;
    if (!workflowPath) {
      throw new ServiceUnavailableException(
        'COMFYUI_WORKFLOW_PATH is required to submit a scene image workflow',
      );
    }

    let workflow: Record<string, unknown>;
    let settings: Record<string, string | number | boolean>;
    try {
      const raw = await fs.readFile(workflowPath, 'utf8');
      ({ workflow, settings } = this.prepareWorkflow(JSON.parse(raw), request));
    } catch (error) {
      throw new ServiceUnavailableException(
        `Unable to load ComfyUI workflow: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

    const { submitted, output } = await this.gpu.runExclusive(async () => {
      const submit = await fetch(`${this.baseUrl}/prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!submit.ok) {
        throw new ServiceUnavailableException(
          `ComfyUI prompt submission failed (${submit.status}): ${await submit.text()}`,
        );
      }

      const submitted = await submit.json() as { prompt_id?: string };
      if (!submitted.prompt_id) {
        throw new ServiceUnavailableException('ComfyUI did not return a prompt ID');
      }

      const output = await this.waitForOutput(submitted.prompt_id);
      return { submitted, output };
    });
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
        ...settings,
        referenceConditioning: false,
      },
    };
  }

  private prepareWorkflow(raw: unknown, request: ImageGenerationRequest): {
    workflow: Record<string, unknown>;
    settings: Record<string, string | number | boolean>;
  } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Workflow must be a JSON object');
    const workflow = raw as Record<string, unknown>;
    const nodes = Object.values(workflow).map((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workflow node');
      const node = value as { class_type?: unknown; inputs?: unknown };
      if (typeof node.class_type !== 'string' || !node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) {
        throw new Error('Invalid workflow node inputs');
      }
      return { type: node.class_type, inputs: node.inputs as Record<string, unknown> };
    });
    const one = (type: string) => {
      const matches = nodes.filter((node) => node.type === type);
      if (matches.length !== 1) throw new Error(`Workflow must contain exactly one ${type} node`);
      return matches[0].inputs;
    };
    const sampler = one('KSampler');
    const latent = one('EmptyLatentImage');
    const checkpoint = one('CheckpointLoaderSimple');
    const positive = nodes.filter((node) => node.type === 'CLIPTextEncode' && node.inputs.text === '{{prompt}}');
    const negative = nodes.filter((node) => node.type === 'CLIPTextEncode' && node.inputs.text === '{{negative_prompt}}');
    if (positive.length !== 1 || negative.length !== 1) throw new Error('Workflow requires distinct prompt placeholders');
    positive[0].inputs.text = request.prompt;
    negative[0].inputs.text = request.negativePrompt ?? '';
    const width = request.width ?? 768;
    const height = request.height ?? 432;
    const steps = process.env.COMFYUI_STEPS ? Number(process.env.COMFYUI_STEPS) : sampler.steps;
    const seed = request.seed ?? randomInt(0, 2 ** 48 - 1);
    const samplerName = process.env.COMFYUI_SAMPLER?.trim() || sampler.sampler_name;
    const checkpointName = process.env.COMFYUI_CHECKPOINT?.trim() || checkpoint.ckpt_name;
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
    return { workflow, settings: { width, height, seed, steps, sampler: samplerName, checkpoint: checkpointName } };
  }

  private async waitForOutput(promptId: string): Promise<{ bytes: Buffer }> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await fetch(`${this.baseUrl}/history/${promptId}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException(`ComfyUI history request failed (${response.status}): ${await response.text()}`);
      }
      if (response.ok) {
        const history = await response.json() as Record<string, {
          outputs?: Record<string, { images?: Array<{ filename: string; subfolder?: string; type?: string }> }>;
          status?: { status_str?: string; messages?: unknown };
        }>;
        const promptHistory = history[promptId];
        if (promptHistory?.status?.status_str === 'error') {
          throw new ServiceUnavailableException(`ComfyUI execution failed: ${JSON.stringify(promptHistory.status.messages ?? [])}`);
        }
        const image = Object.values(promptHistory?.outputs ?? {})
          .flatMap((output) => output.images ?? [])
          .find((item) => item.filename);
        if (image) {
          const params = new URLSearchParams({
            filename: image.filename,
            subfolder: image.subfolder ?? '',
            type: image.type ?? 'output',
          });
          const download = await fetch(`${this.baseUrl}/view?${params.toString()}`, {
            signal: AbortSignal.timeout(30_000),
          });
          if (!download.ok) {
            throw new ServiceUnavailableException(
              `ComfyUI image download failed (${download.status})`,
            );
          }
          return { bytes: Buffer.from(await download.arrayBuffer()) };
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    throw new ServiceUnavailableException('ComfyUI image generation timed out');
  }
}
