import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { requestContext } from '../context/request-context';
import { AuthService } from './auth.service';
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  parseCookies,
  SESSION_COOKIE,
} from './cookies';
import { IS_PUBLIC_KEY } from './public.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Guard global: sesi cookie httpOnly wajib kecuali @Public(); CSRF double-submit untuk method non-GET (BE spec §5.1). */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    )
      return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    const user = token ? await this.auth.authenticate(token) : null;
    if (!user)
      throw new UnauthorizedException('Silakan login terlebih dahulu.');

    if (!SAFE_METHODS.has(req.method)) {
      const header = req.headers[CSRF_HEADER];
      const csrf = cookies[CSRF_COOKIE];
      if (typeof header !== 'string' || !csrf || !safeEqual(header, csrf)) {
        throw new ForbiddenException('Token CSRF tidak valid.');
      }
    }

    req.user = user;
    requestContext.setUser(user.id);
    return true;
  }
}
