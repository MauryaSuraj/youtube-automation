import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { SetupOwnerDto } from './dto/setup-owner.dto';
import { LoginDto } from './dto/login.dto';
import { SessionGuard } from '../common/auth/session.guard';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { AuthenticatedUser } from '../common/auth/auth.types';

@ApiTags('Authentication')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('status')
  async status() {
    return this.authService.getStatus();
  }

  @Post('setup')
  async setup(
    @Body() dto: SetupOwnerDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.setupOwner(dto, request);
    this.setCookies(response, result.sessionToken, result.csrfToken, result.expiresAt);
    return { user: result.user, csrfToken: result.csrfToken };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(dto, request);
    this.setCookies(response, result.sessionToken, result.csrfToken, result.expiresAt);
    return { user: result.user, csrfToken: result.csrfToken };
  }

  @Post('logout')
  @UseGuards(SessionGuard)
  @ApiCookieAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const cookies = (request as Request & { cookies: Record<string, string> }).cookies;
    await this.authService.logout(cookies?.['ai_creator_session']);
    response.clearCookie('ai_creator_session', { path: '/' });
    response.clearCookie('ai_creator_csrf', { path: '/' });
  }

  @Get('me')
  @UseGuards(SessionGuard)
  @ApiCookieAuth()
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.me(user.id);
  }

  private setCookies(
    response: Response,
    sessionToken: string,
    csrfToken: string,
    expiresAt: Date,
  ): void {
    const secure =
      (process.env.COOKIE_SECURE ?? 'false').toLowerCase() === 'true';
    response.cookie('ai_creator_session', sessionToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      expires: expiresAt,
      path: '/',
    });
    response.cookie('ai_creator_csrf', csrfToken, {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      expires: expiresAt,
      path: '/',
    });
  }
}
