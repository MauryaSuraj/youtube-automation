import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OllamaTextProvider } from './ollama-text-provider';

type ModelTask = 'research' | 'script' | 'editing' | 'visualPrompt';

@Injectable()
export class ModelRegistryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ollama: OllamaTextProvider,
  ) {}

  async installedModels() {
    const names = await this.ollama.listModels();
    const configured = await this.prisma.aiModel.findMany({
      where: { provider: { name: 'ollama' }, name: { in: names } },
      select: { name: true, isDefault: true },
    });
    const defaults = new Set(configured.filter((model) => model.isDefault).map((model) => model.name));
    return names.map((name) => ({ name, isDefault: defaults.has(name) }));
  }

  async resolve(task: ModelTask, channelId: string, requested?: string): Promise<string> {
    const settings = await this.prisma.channelSettings.findUnique({
      where: { channelId },
      select: { aiPromptConfig: true },
    });
    const config = settings?.aiPromptConfig;
    const models = config && typeof config === 'object' && !Array.isArray(config)
      ? config.models : undefined;
    const channelModel = models && typeof models === 'object' && !Array.isArray(models)
      ? models[task] : undefined;
    const envName: Record<ModelTask, string> = {
      research: 'OLLAMA_RESEARCH_MODEL',
      script: 'OLLAMA_SCRIPT_MODEL',
      editing: 'OLLAMA_EDITING_MODEL',
      visualPrompt: 'OLLAMA_VISUAL_PROMPT_MODEL',
    };
    const defaultModel = await this.prisma.aiModel.findFirst({
      where: { provider: { name: 'ollama' }, isDefault: true },
      select: { name: true },
    });
    const name = requested?.trim() ||
      (typeof channelModel === 'string' ? channelModel.trim() : '') ||
      process.env[envName[task]]?.trim() ||
      process.env.OLLAMA_TEXT_MODEL?.trim() ||
      defaultModel?.name;
    if (!name) {
      throw new ServiceUnavailableException(`No Ollama model configured for ${task}`);
    }
    const installed = await this.ollama.listModels();
    if (!installed.includes(name)) {
      throw new BadRequestException(`Ollama model "${name}" is not installed`);
    }
    return name;
  }
}