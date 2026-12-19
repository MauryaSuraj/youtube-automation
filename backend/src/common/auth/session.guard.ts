import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';

interface RequestWithAuth extends Request {
  user?: {
    id: string;
    email: string;
    name: string;
    role: 'OWNER';
  };
  cookies: Record<string, string>;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAuth>();
    const response = context.switchToHttp().getResponse<Response>();
    const sessionToken = request.cookies?.['ai_creator_session'];

    if (!sessionToken) {
      throw new UnauthorizedException('Authentication required');
    }

    const tokenHash = this.hash(sessionToken);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Session is invalid or expired');
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const csrfToken = request.get('x-csrf-token');
      if (!csrfToken || !this.hashesEqual(this.hash(csrfToken), session.csrfHash)) {
        throw new UnauthorizedException('Invalid CSRF token');
      }
    }

    request.user = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      role: 'OWNER',
    };

    response.setHeader('Cache-Control', 'no-store');
    return true;
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private hashesEqual(left: string, right: string): boolean {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    const rightBufferPrepared = Buffer.from(right);
    return (
      leftBuffer.length === rightBufferPrepared.length &&
      timingSafeEqual(leftBuffer, rightBufferPrepared)
    );
  }
}
