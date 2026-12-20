import { BadRequestException, Injectable } from '@nestjs/common';
import { ModelRegistryService } from '../ai/model-registry.service';
import { OllamaTextProvider } from '../ai/ollama-text-provider';
import { Prisma } from '@prisma/client';

@Injectable()
export class VisualPromptService {
  constructor(
    private readonly models: ModelRegistryService,
    private readonly ollama: OllamaTextProvider,
  ) {}

  async generate(channel: {
    id: string;
    niche: string | null;
    subNiche: string | null;
    contentFormat: string | null;
    settings?: { aiPromptConfig: Prisma.JsonValue } | null;
  }, scene: {
    sceneTitle: string;
    narration: string;
    visualDescription: string;
    imagePrompt: string | null;
  }): Promise<{ prompt: string; instructions: string; model: string }> {
    if (!scene.imagePrompt?.trim()) {
      throw new BadRequestException('Scene image prompt is missing; edit the scene before generating an image');
    }
    const model = await this.models.resolve('visualPrompt', channel.id);
    const config = channel.settings?.aiPromptConfig;
    const visualStyle = config && typeof config === 'object' && !Array.isArray(config)
      && typeof config.visualStyle === 'string' ? config.visualStyle : 'unspecified';
    const instructions = [
      'Write a specific English image-generation prompt faithful to the source scene.',
      'Translate visual details without inventing a setting, characters, clothing, religion, or events.',
      'Return one JSON object with a non-empty "prompt" string. No markdown.',
      `Channel niche: ${channel.niche ?? 'unspecified'}`,
      `Channel sub-niche: ${channel.subNiche ?? 'unspecified'}`,
      `Channel content format: ${channel.contentFormat ?? 'unspecified'}`,
      `Channel visual style: ${visualStyle}`,
      `Scene title: ${scene.sceneTitle}`,
      `Scene narration: ${scene.narration}`,
      `Visual description: ${scene.visualDescription}`,
      `Scene image prompt: ${scene.imagePrompt}`,
    ].join('\n');
    const result = await this.ollama.generate({
      model,
      prompt: instructions,
      temperature: 0.2,
      timeoutMs: 120_000,
      numPredict: 800,
      formatSchema: {
        type: 'object',
        properties: { prompt: { type: 'string' } },
        required: ['prompt'],
      },
    });
    let response: unknown;
    try {
      response = JSON.parse(result.text);
    } catch {
      throw new BadRequestException('Visual-prompt model returned invalid JSON');
    }
    const prompt = response && typeof response === 'object' && 'prompt' in response
      ? response.prompt : undefined;
    if (typeof prompt !== 'string' || prompt.trim().length < 20 ||
        prompt.length > 4000 || !/[a-zA-Z]/.test(prompt) || /[\u0900-\u097f]/u.test(prompt)) {
      throw new BadRequestException('Visual-prompt model must return a valid English visual prompt');
    }
    return { prompt: prompt.trim(), instructions, model };
  }
}