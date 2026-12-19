import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const host = process.env.POSTGRES_HOST ?? '127.0.0.1';
    const port = process.env.POSTGRES_PORT ?? '5432';
    const database = process.env.POSTGRES_DB ?? 'ai_creator';
    const username = process.env.POSTGRES_USER ?? 'ai_creator';
    const password = process.env.POSTGRES_PASSWORD;
    const databaseUrl =
      password && host !== '127.0.0.1'
        ? `postgresql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${port}/${database}?schema=public`
        : process.env.DATABASE_URL;

    super(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : undefined);
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async isHealthy(): Promise<boolean> {
    await this.$queryRaw`SELECT 1`;
    return true;
  }
}
