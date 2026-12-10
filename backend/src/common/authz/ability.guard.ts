import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { AbilityFactory, AppAbility } from './ability.factory';
import { CHECK_ABILITY_KEY, RequiredAbility } from './check-ability.decorator';

type WithAbility = Request & { ability?: AppAbility };

/** Menolak (403) bila user tidak punya izin `@CheckAbility(action, subject)`. Ability di-cache di `req.ability`. */
@Injectable()
export class AbilityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly abilities: AbilityFactory,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets))
      return true;
    const required = this.reflector.getAllAndOverride<
      RequiredAbility | undefined
    >(CHECK_ABILITY_KEY, targets);
    if (!required) return true;

    const req = ctx.switchToHttp().getRequest<WithAbility>();
    if (!req.user)
      throw new ForbiddenException(
        'Anda tidak berhak mengakses sumber daya ini.',
      );
    req.ability ??= await this.abilities.build(req.user);
    if (!req.ability.can(required.action, required.subject)) {
      throw new ForbiddenException('Anda tidak berhak melakukan aksi ini.');
    }
    return true;
  }
}
