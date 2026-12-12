import { ForbiddenException } from '@nestjs/common';
import { accessibleBy } from '@casl/prisma';
import type { AppAbility } from './ability.factory';

/**
 * Klausa `where` Prisma yang membatasi query pada record yang boleh diakses user (lapis kedua otorisasi, wajib di query daftar/detail):
 *
 *   prisma.client.client.findMany({ where: { AND: [filter, accessibleWhere(ability, 'read', 'Client')] } })
 *
 * Melempar ForbiddenError (→ 403) bila user sama sekali tidak punya izin pada subject itu. Tidak pernah mengembalikan
 * filter kosong: hasil yang bukan objek dianggap bug dan dilempar, supaya query tidak gagal terbuka.
 */
export function accessibleWhere(
  ability: AppAbility,
  action: string,
  subject: string,
): Record<string, unknown> {
  // Gagal tertutup: tanpa satu pun aturan untuk subject ini, @casl/prisma mengembalikan `{ OR: [] }`, dan Prisma
  // memperlakukan `OR: []` di dalam `AND` sebagai tanpa filter, sehingga semua baris lolos. Tolak sebelum query dibuat.
  if (!ability.can(action, subject))
    throw new ForbiddenException('Anda tidak berhak melakukan aksi ini.');
  const where = (
    accessibleBy(ability, action) as unknown as { ofType(s: string): unknown }
  ).ofType(subject);
  if (!where || typeof where !== 'object') {
    throw new Error(
      `accessibleWhere(${action}, ${subject}) tidak menghasilkan filter; query dibatalkan agar tidak membocorkan data.`,
    );
  }
  return where as Record<string, unknown>;
}

/**
 * Apakah user punya izin `action` pada `subject` TANPA batasan kondisi (scope `all`)? Dipakai untuk aksi administratif
 * (kelola user, peran, kalender) yang tidak boleh dilakukan peran ber-scope `assigned` walau lolos @CheckAbility.
 */
export function canUnrestricted(
  ability: AppAbility,
  action: string,
  subject: string,
): boolean {
  return ability
    .rulesFor(action, subject)
    .some((r) => !r.conditions && !r.inverted);
}
