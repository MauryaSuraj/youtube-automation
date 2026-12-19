import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateChannelDto } from './dto/create-channel.dto';
import { UpdateChannelDto } from './dto/update-channel.dto';

@Injectable()
export class ChannelsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(ownerId: string) {
    return this.prisma.channel.findMany({
      where: { ownerId },
      include: { settings: true, branding: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(ownerId: string, id: string) {
    const channel = await this.prisma.channel.findFirst({
      where: { id, ownerId },
      include: { settings: true, branding: true, schedules: true },
    });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    return channel;
  }

  async create(ownerId: string, dto: CreateChannelDto) {
    const { settings, branding, brandIdentity, ...channelData } = dto;

    try {
      const channel = await this.prisma.$transaction(async (transaction) => {
        const created = await transaction.channel.create({
          data: {
            ...channelData,
            ownerId,
            settings: settings
              ? {
                  create: {
                    seoPreferences: (settings.seoPreferences ?? {}) as Prisma.JsonObject,
                    aiPromptConfig: (settings.aiPromptConfig ?? {}) as Prisma.JsonObject,
                    monetizationEnabled: settings.monetizationEnabled ?? false,
                  },
                }
              : { create: {} },
            branding: branding
              ? {
                  create: {
                    logoUrl: branding.logoUrl,
                    bannerUrl: branding.bannerUrl,
                    primaryColor: branding.primaryColor,
                    secondaryColor: branding.secondaryColor,
                    brandIdentity: (branding.brandIdentity ?? brandIdentity ?? {}) as Prisma.JsonObject,
                  },
                }
              : { create: { brandIdentity: (brandIdentity ?? {}) as Prisma.JsonObject } },
          },
          include: { settings: true, branding: true },
        });

        await transaction.auditLog.create({
          data: {
            userId: ownerId,
            action: 'CHANNEL_CREATE',
            entityType: 'channel',
            entityId: created.id,
          },
        });
        return created;
      });
      return channel;
    } catch (error) {
      this.throwKnownConflict(error);
      throw error;
    }
  }

  async update(ownerId: string, id: string, dto: UpdateChannelDto) {
    await this.findOne(ownerId, id);
    const { settings, branding, ...channelData } = dto;

    try {
      const channel = await this.prisma.$transaction(async (transaction) => {
        const updated = await transaction.channel.update({
          where: { id },
          data: {
            ...channelData,
            settings: settings
              ? {
                  upsert: {
                    create: {
                      seoPreferences: (settings.seoPreferences ?? {}) as Prisma.JsonObject,
                      aiPromptConfig: (settings.aiPromptConfig ?? {}) as Prisma.JsonObject,
                      monetizationEnabled: settings.monetizationEnabled ?? false,
                    },
                    update: {
                      ...(settings.seoPreferences !== undefined
                        ? { seoPreferences: settings.seoPreferences as Prisma.JsonObject }
                        : {}),
                      ...(settings.aiPromptConfig !== undefined
                        ? { aiPromptConfig: settings.aiPromptConfig as Prisma.JsonObject }
                        : {}),
                      ...(settings.monetizationEnabled !== undefined
                        ? { monetizationEnabled: settings.monetizationEnabled }
                        : {}),
                    },
                  },
                }
              : undefined,
            branding: branding
              ? {
                  upsert: {
                    create: {
                      logoUrl: branding.logoUrl,
                      bannerUrl: branding.bannerUrl,
                      primaryColor: branding.primaryColor,
                      secondaryColor: branding.secondaryColor,
                      brandIdentity: (branding.brandIdentity ?? {}) as Prisma.JsonObject,
                    },
                    update: {
                      ...(branding.logoUrl !== undefined
                        ? { logoUrl: branding.logoUrl }
                        : {}),
                      ...(branding.bannerUrl !== undefined
                        ? { bannerUrl: branding.bannerUrl }
                        : {}),
                      ...(branding.primaryColor !== undefined
                        ? { primaryColor: branding.primaryColor }
                        : {}),
                      ...(branding.secondaryColor !== undefined
                        ? { secondaryColor: branding.secondaryColor }
                        : {}),
                      ...(branding.brandIdentity !== undefined
                        ? { brandIdentity: branding.brandIdentity as Prisma.JsonObject }
                        : {}),
                    },
                  },
                }
              : undefined,
          },
          include: { settings: true, branding: true, schedules: true },
        });

        await transaction.auditLog.create({
          data: {
            userId: ownerId,
            action: 'CHANNEL_UPDATE',
            entityType: 'channel',
            entityId: id,
          },
        });
        return updated;
      });
      return channel;
    } catch (error) {
      this.throwKnownConflict(error);
      throw error;
    }
  }

  async remove(ownerId: string, id: string): Promise<void> {
    await this.findOne(ownerId, id);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.channel.delete({ where: { id } });
      await transaction.auditLog.create({
        data: {
          userId: ownerId,
          action: 'CHANNEL_DELETE',
          entityType: 'channel',
          entityId: id,
        },
      });
    });
  }

  private throwKnownConflict(error: unknown): void {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ConflictException('Channel configuration conflicts with an existing channel');
    }
  }
}
