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
        deleteMany: jest.fn(),
        create: jest.fn(async ({ data }: { data: unknown }) => {
          scenes.push(data);
        }),
        findMany: jest.fn().mockResolvedValue(scenes),
      },
      approval: { create: jest.fn() },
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
});
