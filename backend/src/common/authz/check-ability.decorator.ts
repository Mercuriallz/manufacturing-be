import { SetMetadata } from '@nestjs/common';

export const CHECK_ABILITY_KEY = 'check_ability';
export interface RequiredAbility {
  action: string;
  subject: string;
}

/** Lapis pertama: izin tingkat modul/aksi di controller. Lapis kedua adalah `accessibleWhere()` di query. */
export const CheckAbility = (action: string, subject: string) =>
  SetMetadata(CHECK_ABILITY_KEY, { action, subject } satisfies RequiredAbility);
