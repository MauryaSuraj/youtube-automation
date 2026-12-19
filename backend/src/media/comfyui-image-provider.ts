import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  ImageGenerationProvider,
  ImageGenerationRequest,
  ImageGenerationResult,
} from './providers';

@Injectable()
export class ComfyUiImageProvider implements ImageGenerationProvider {
  readonly name = 'comfyui';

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
    try {
      const raw = await fs.readFile(workflowPath, 'utf8');
      const prepared = raw
        .replaceAll('{{prompt}}', request.prompt.replaceAll('"', '\\"'))
        .replaceAll('{{negative_prompt}}', (request.negativePrompt ?? '').replaceAll('"', '\\"'))
        .replaceAll('{{width}}', String(request.width ?? 1920))
        .replaceAll('{{height}}', String(request.height ?? 1080));
      workflow = JSON.parse(prepared) as Record<string, unknown>;
    } catch (error) {
      throw new ServiceUnavailableException(
        `Unable to load ComfyUI workflow: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }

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
    const storageRoot =
      process.env.MEDIA_STORAGE_PATH ?? path.resolve(process.cwd(), '../storage');
    const relativePath = `channels/shared/images/${randomUUID()}.png`;
    const destination = path.resolve(storageRoot, relativePath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, output.bytes);

    return {
      providerName: this.name,
      providerModel: process.env.COMFYUI_MODEL ?? 'configured-workflow',
      relativePath,
      mimeType: 'image/png',
      metadata: {
        promptId: submitted.prompt_id,
        width: request.width ?? 1920,
        height: request.height ?? 1080,
      },
    };
  }

  private async waitForOutput(promptId: string): Promise<{ bytes: Buffer }> {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await fetch(`${this.baseUrl}/history/${promptId}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const history = await response.json() as Record<string, {
          outputs?: Record<string, { images?: Array<{ filename: string; subfolder?: string; type?: string }> }>;
        }>;
        const promptHistory = history[promptId];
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
