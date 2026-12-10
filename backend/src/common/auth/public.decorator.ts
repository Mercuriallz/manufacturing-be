import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'is_public';
/** Route tanpa sesi (login, health). Default semua route butuh sesi. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
