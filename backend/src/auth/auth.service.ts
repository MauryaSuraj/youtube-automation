import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes, createHash } from 'node:crypto';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { SetupOwnerDto } from './dto/setup-owner.dto';
import { LoginDto } from './dto/login.dto';

export interface AuthSessionResult {
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
  user: {
    id: string;
    email: string;
    name: string;
    role: 'OWNER';
  };
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async setupOwner(dto: SetupOwnerDto, request: Request): Promise<AuthSessionResult> {
    const existingCount = await this.prisma.user.count();
    if (existingCount > 0) {
      throw new ConflictException('The owner account has already been configured');
    }

    const email = dto.email.trim().toLowerCase();
    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });

    const user = await this.prisma.user.create({
      data: {
        email,
        name: dto.name.trim(),
        passwordHash,
        role: 'OWNER',
        status: 'ACTIVE',
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'OWNER_SETUP',
        entityType: 'user',
        entityId: user.id,
      },
    });

    return this.createSession(user, request);
  }

  async login(dto: LoginDto, request: Request): Promise<AuthSessionResult> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Invalid credentials');
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'LOGIN',
        entityType: 'user',
        entityId: user.id,
        metadata: { ipAddress: request.ip ?? null },
      },
    });

    return this.createSession(user, request);
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (!sessionToken) {
      return;
    }

    await this.prisma.session.updateMany({
      where: { tokenHash: this.hash(sessionToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async me(userId: string): Promise<{ id: string; email: string; name: string; role: 'OWNER' }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new BadRequestException('Owner account no longer exists');
    }
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: 'OWNER',
    };
  }

  async getStatus(): Promise<{ ownerConfigured: boolean }> {
    return { ownerConfigured: (await this.prisma.user.count()) > 0 };
  }

  private async createSession(
    user: {
      id: string;
      email: string;
      name: string;
    },
    request: Request,
  ): Promise<AuthSessionResult> {
    const sessionToken = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: this.hash(sessionToken),
        csrfHash: this.hash(csrfToken),
        expiresAt,
        ipAddress: request.ip,
        userAgent: request.get('user-agent'),
      },
    });

    return {
      sessionToken,
      csrfToken,
      expiresAt,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: 'OWNER',
      },
    };
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
