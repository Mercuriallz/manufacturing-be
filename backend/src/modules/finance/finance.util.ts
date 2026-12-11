import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { DbTx } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';

export const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

export function err(
  code: string,
  message: string,
  ref?: { type: string; id: string },
) {
  return new BusinessRuleError(code, message, [{ code, message, ref }]);
}

/** Notifikasi in-app ke pengguna aktif berperan tertentu atau ke satu pengguna. Hanya mencatat pemberitahuan, tanpa memengaruhi aturan. */
export async function notify(
  tx: DbTx,
  clock: ClockService,
  to: { role: string } | { userId: bigint },
  entity: { type: string; id: bigint },
  message: string,
) {
  const userIds =
    'userId' in to
      ? [to.userId]
      : (
          await tx.userRole.findMany({
            where: { role: { code: to.role }, user: { isActive: true } },
            select: { userId: true },
          })
        ).map((r) => r.userId);
  if (!userIds.length) return;
  await tx.notification.createMany({
    data: userIds.map((userId) => ({
      userId,
      entityType: entity.type,
      entityId: entity.id,
      channel: 'in_app',
      sentAt: clock.now(),
      message,
    })),
  });
}
