import { BadRequestException } from '@nestjs/common';
import { ModelRegistryService } from './model-registry.service';

describe('ModelRegistryService', () => {
  const prisma = {
    channelSettings: { findUnique: jest.fn() },
    aiModel: { findFirst: jest.fn(), findMany: jest.fn() },
  };
  const ollama = { listModels: jest.fn() };
  const registry = new ModelRegistryService(prisma as never, ollama as never);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.channelSettings.findUnique.mockResolvedValue({
      aiPromptConfig: { models: { research: 'research:latest', script: 'script:latest' } },
    });
    prisma.aiModel.findFirst.mockResolvedValue({ name: 'default:latest' });
    prisma.aiModel.findMany.mockResolvedValue([{ name: 'default:latest', isDefault: true }]);
    ollama.listModels.mockResolvedValue(['research:latest', 'script:latest', 'default:latest']);
  });

  it('resolves channel task models and explicit selections', async () => {
    await expect(registry.resolve('research', 'channel')).resolves.toBe('research:latest');
    await expect(registry.resolve('script', 'channel')).resolves.toBe('script:latest');
    await expect(registry.resolve('research', 'channel', 'default:latest')).resolves.toBe('default:latest');
  });

  it('rejects unavailable models rather than substituting another', async () => {
    await expect(registry.resolve('script', 'channel', 'missing:latest')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists only installed models while retaining the configured default', async () => {
    await expect(registry.installedModels()).resolves.toEqual([
      { name: 'research:latest', isDefault: false },
      { name: 'script:latest', isDefault: false },
      { name: 'default:latest', isDefault: true },
    ]);
  });
});