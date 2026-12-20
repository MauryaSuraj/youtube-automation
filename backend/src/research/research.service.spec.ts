import { NotFoundException } from '@nestjs/common';
import { ResearchService } from './research.service';

describe('ResearchService', () => {
  it('rejects research when the channel belongs to another owner', async () => {
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new ResearchService(prisma as never, {} as never, {} as never);

    await expect(
      service.ideas('owner-a', 'channel-b'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses owner and channel identifiers for idea queries', async () => {
    const prisma = {
      channel: { findFirst: jest.fn().mockResolvedValue({ id: 'channel-a' }) },
      contentIdea: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new ResearchService(prisma as never, {} as never, {} as never);

    await service.ideas('owner-a', 'channel-a');

    expect(prisma.contentIdea.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: 'owner-a', channelId: 'channel-a' },
      }),
    );
  });
});
