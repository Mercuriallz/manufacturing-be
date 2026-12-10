import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AppAbility } from './ability.factory';

/** Ability user yang sudah dibangun AbilityGuard. Route harus memakai @CheckAbility agar ability tersedia. */
export const CurrentAbility = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AppAbility => {
    const req = ctx
      .switchToHttp()
      .getRequest<Request & { ability?: AppAbility }>();
    if (!req.ability)
      throw new Error(
        'Ability belum tersedia: pastikan route memakai @CheckAbility.',
      );
    return req.ability;
  },
);
