import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  TextGenerationProvider,
  TextGenerationRequest,
  TextGenerationResult,
} from './text-generation-provider.interface';
import { GpuExecutionFinishedError, GpuSchedulerService } from '../redis/gpu-scheduler.service';

interface OllamaTagsResponse {
  models?: Array<{ name?: string }>;
}

interface OllamaGenerateResponse {
  response?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  total_duration?: number;
  done_reason?: string;
}

@Injectable()
export class OllamaTextProvider implements TextGenerationProvider {
  readonly name = 'ollama';
  readonly supportedCapabilities = ['text-generation', 'structured-json'] as const;

  constructor(private readonly gpu: GpuSchedulerService) {}

  private get baseUrl(): string {
    return (process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  }

  async healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      return response.ok
        ? { status: 'healthy' }
        : { status: 'unhealthy', detail: `Ollama returned ${response.status}` };
    } catch (error) {
      return {
        status: 'unhealthy',
        detail: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async listModels(): Promise<string[]> {
    const response = await fetch(`${this.baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new ServiceUnavailableException(`Ollama returned ${response.status}`);
    }
    const data = (await response.json()) as OllamaTagsResponse;
    return (data.models ?? [])
      .map((model) => model.name)
      .filter((name): name is string => Boolean(name));
  }

  async verifyNoLoadedModels(): Promise<void> {
    let response: Response;
    let data: unknown;
    try {
      response = await fetch(`${this.baseUrl}/api/ps`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
      data = await response.json();
    } catch (error) {
      throw new ServiceUnavailableException(
        `Cannot check Ollama; reservation retained: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        !Array.isArray((data as { models?: unknown }).models)) {
      throw new ConflictException('Ollama model state is invalid; reservation retained');
    }
    if ((data as { models: unknown[] }).models.length) {
      throw new ConflictException('Ollama has loaded models; verify all work stopped before recovery');
    }
  }

  async generate(request: TextGenerationRequest): Promise<TextGenerationResult> {
    const startedAt = Date.now();
    const scriptSchema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        language: { type: 'string' },
        summary: { type: 'string' },
        scenes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sceneNumber: { type: 'integer' },
              sceneTitle: { type: 'string' },
              durationSeconds: { type: 'integer' },
              narration: { type: 'string' },
              visualDescription: { type: 'string' },
            },
            required: [
              'sceneNumber',
              'sceneTitle',
              'durationSeconds',
              'narration',
              'visualDescription',
            ],
          },
        },
        closingCallToAction: { type: 'string' },
      },
      required: ['title', 'language', 'summary', 'scenes'],
    };
    return this.gpu.runExclusive(async () => {
      const response = await fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          prompt: request.prompt,
          stream: false,
          ...(request.images?.length ? { images: request.images } : {}),
          keep_alive: 0,
          format: request.formatSchema ?? scriptSchema,
          options: {
            temperature: request.temperature ?? 0.7,
            num_predict: request.numPredict ?? 5000,
            repeat_penalty: request.repeatPenalty ?? 1.12,
            repeat_last_n: request.repeatLastN ?? 64,
            num_ctx: request.numCtx ?? 8192,
            top_p: 0.9,
          },
        }),
        signal: AbortSignal.timeout(request.timeoutMs ?? 120_000),
      });

      if (!response.ok) {
        const detail = await response.text();
        if ([400, 404, 422].includes(response.status)) {
          throw new GpuExecutionFinishedError(`Ollama rejected generation (${response.status}): ${detail}`);
        }
        throw new ServiceUnavailableException(
          `Ollama generation failed (${response.status}): ${detail}`,
        );
      }

      const data = (await response.json()) as OllamaGenerateResponse;
      return {
        text: data.response ?? '',
        model: request.model,
        promptTokens: data.prompt_eval_count ?? 0,
        completionTokens: data.eval_count ?? 0,
        durationMs: Date.now() - startedAt,
        ...(typeof data.done_reason==='string'?{doneReason:data.done_reason}:{}),
      };
    }, 'ollama');
  }
}
