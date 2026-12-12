import { MeDto } from '../../contracts/responses';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { packRules } from '@casl/ability/extra';
import type { Request, Response } from 'express';
import { AbilityFactory } from '../authz/ability.factory';
import { SkipAudit } from '../audit/audit.decorators';
import { LoginDto } from './auth.dto';
import { AuthService } from './auth.service';
import type { AuthUser } from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { CSRF_COOKIE, SESSION_COOKIE } from './cookies';
import { Public } from './public.decorator';

@ApiTags('auth')
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly abilities: AbilityFactory,
  ) {}

  @Public()
  @SkipAudit()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const s = await this.auth.login(dto.email, dto.password, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    const secure = process.env.NODE_ENV === 'production';
    res.cookie(SESSION_COOKIE, s.token, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: s.maxAgeMs,
    });
    // dibaca JS frontend lalu dikirim balik di header x-csrf-token (double-submit)
    res.cookie(CSRF_COOKIE, s.csrf, {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: s.maxAgeMs,
    });
    return { ok: true };
  }

  @SkipAudit()
  @Post('auth/logout')
  @HttpCode(204)
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(user.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.clearCookie(CSRF_COOKIE, { path: '/' });
  }

  /** User, peran, dan aturan ability yang di-pack (`@casl/ability/extra`) agar FE memakai aturan yang sama. */
  @Get('me')
  @ApiOkResponse({ type: MeDto })
  async me(@CurrentUser() user: AuthUser) {
    const ability = await this.abilities.build(user);
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        userKind: user.userKind,
        roles: user.roles,
      },
      abilities: packRules(ability.rules as never),
      menuModules: await this.abilities.menuModules(user),
    };
  }
}
