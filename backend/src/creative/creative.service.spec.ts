import { NotFoundException } from '@nestjs/common';
import { CreativeService } from './creative.service';

describe('CreativeService', () => {
  it('rejects characters outside the selected channel', async () => {
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new CreativeService(prisma as never);

    await expect(
      service.characters('owner-a', 'channel-b'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates channel-scoped scene breakdown rows', async () => {
    const scenes: unknown[] = [];
    const transaction = {
      scriptScene: {
        create: jest.fn(async ({ data }: { data: unknown }) => {
          scenes.push(data);
        }),
        findMany: jest.fn().mockResolvedValue(scenes),
      },
      approval: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    };
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue({ id: 'channel-a' }) },
      script: {
        findFirst: jest.fn().mockResolvedValue({ id: 'script-a', version: 1 }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'script-a',
          version: 1,
          content: {
            scenes: [{
              sceneNumber: 1,
              sceneTitle: 'Opening',
              durationSeconds: 60,
              narration: 'A complete narration for the opening scene.',
              visualDescription: 'A detailed visual description.',
            }],
          },
        }),
      },
      $transaction: jest.fn(async (callback: (tx: unknown) => unknown) =>
        callback(transaction)),
    };
    const service = new CreativeService(prisma as never);

    const result = await service.sceneBreakdown('owner-a', 'channel-a', 'script-a');

    expect(result).toHaveLength(1);
    expect(transaction.scriptScene.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channelId: 'channel-a',
          ownerId: 'owner-a',
          sceneNumber: 1,
        }),
      }),
    );
  });

  it('preserves existing scenes and does not create another approval for the same version', async () => {
    const existing = [{ id: 'existing', sceneNumber: 1, narration: 'Edited narration' }];
    const transaction = {
      scriptScene: {
        findMany: jest.fn().mockResolvedValue(existing),
        create: jest.fn(),
      },
      approval: {
        findFirst: jest.fn().mockResolvedValue({ id: 'approval' }),
        create: jest.fn(),
      },
    };
    const prisma = {
      script: {
        findFirst: jest.fn().mockResolvedValue({ id: 'script-a' }),
        findUnique: jest.fn().mockResolvedValue({
          version: 1,
          content: { scenes: [{ sceneNumber: 1, narration: 'Original narration' }] },
        }),
      },
      $transaction: jest.fn(async (callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    const service = new CreativeService(prisma as never);

    await expect(service.sceneBreakdown('owner', 'channel', 'script-a')).resolves.toEqual(existing);
    expect(transaction.scriptScene.create).not.toHaveBeenCalled();
    expect(transaction.approval.create).not.toHaveBeenCalled();
  });

  it('creates a draft script revision when a scene is edited', async () => {
    const updated = {
      id: 'scene', sceneNumber: 1, sceneTitle: 'Title', durationSeconds: 30,
      narration: 'Edited narration', dialogues: [], characterIds: [], backgroundDescription: null,
      visualDescription: 'Visual description', cameraDirection: null, animationDirection: null,
      soundEffects: [], subtitleText: null, imagePrompt: 'Prompt', continuityNotes: null,
    };
    const transaction = {
      script: {
        findFirst: jest.fn().mockResolvedValue({
          version: 1, content: { title: 'Title' }, modelName: 'model', promptId: null,
        }),
        update: jest.fn(),
      },
      scriptScene: {
        update: jest.fn().mockResolvedValue(updated),
        findMany: jest.fn().mockResolvedValue([updated]),
      },
      scriptVersion: { create: jest.fn() },
      approval: { create: jest.fn() },
    };
    const prisma = {
      script: { findFirst: jest.fn().mockResolvedValue({ id: 'script' }) },
      scriptScene: { findFirst: jest.fn().mockResolvedValue({ id: 'scene' }) },
      $transaction: jest.fn(async (callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    };
    await new CreativeService(prisma as never).updateScene('owner', 'channel', 'script', 'scene', { narration: 'Edited narration' });
    expect(transaction.script.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ version: 2, status: 'DRAFT' }),
    }));
    expect(transaction.scriptVersion.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ version: 2, content: expect.objectContaining({ scenes: [expect.objectContaining({ narration: 'Edited narration' })] }) }),
    }));
    expect(transaction.approval.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ version: 2, status: 'PENDING' }),
    }));
  });
});
