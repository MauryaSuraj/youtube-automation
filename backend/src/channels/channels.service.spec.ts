import { NotFoundException } from '@nestjs/common';
import { ChannelsService } from './channels.service';

describe('ChannelsService', () => {
  it('isolates channel queries by owner id', async () => {
    const prisma = {
      channel: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new ChannelsService(prisma as never);

    await service.findAll('owner-a');

    expect(prisma.channel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { ownerId: 'owner-a' },
      }),
    );
  });

  it('does not return another owner channel', async () => {
    const prisma = {
      channel: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const service = new ChannelsService(prisma as never);

    await expect(service.findOne('owner-a', 'channel-b')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
