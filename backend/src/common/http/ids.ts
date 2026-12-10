import { NotFoundException } from '@nestjs/common';
import { z } from 'zod';

/** ID di URL/body berupa string angka (BigInt di DB). Nilai tak valid → -1n sehingga query tidak menemukan apa pun (404). */
export const parseId = (raw: string): bigint =>
  /^\d+$/.test(raw) ? BigInt(raw) : -1n;

export const idString = z.string().regex(/^\d+$/, 'harus berupa angka');

export function notFound(what: string): never {
  throw new NotFoundException(`${what} tidak ditemukan.`);
}
