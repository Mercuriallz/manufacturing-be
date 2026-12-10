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
