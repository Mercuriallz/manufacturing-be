import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { requestContext } from '../context/request-context';
import { DbTx, PrismaService } from '../prisma/prisma.service';
import { ClockService } from '../time/clock.service';

const SENSITIVE = new Set([
  'passwordHash',
  'password',
  'totpSecret',
  'tokenHash',
  'secretRef',
]);

/** Salin ke bentuk JSON-aman (BigInt/Decimal/Date → string) dan buang field sensitif. */
export function sanitize(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined || value === null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (k, v: unknown) =>
      SENSITIVE.has(k) ? undefined : typeof v === 'bigint' ? v.toString() : v,
    ),
  ) as Prisma.InputJsonValue;
}

/** Kolom pembukuan yang selalu berubah; tidak informatif sebagai diff. */
const BOOKKEEPING = new Set(['updatedAt', 'updatedBy']);

/** Hanya field yang berubah, supaya log tidak menyimpan seluruh baris. */
export function diff(before: unknown, after: unknown) {
  const b = (sanitize(before) ?? {}) as Record<string, unknown>;
  const a = (sanitize(after) ?? {}) as Record<string, unknown>;
  const beforeOut: Record<string, unknown> = {};
  const afterOut: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (BOOKKEEPING.has(key)) continue;
    if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
      if (key in b) beforeOut[key] = b[key];
      if (key in a) afterOut[key] = a[key];
    }
  }
  return { before: beforeOut, after: afterOut };
}

export interface RecordInput {
  entityType: string;
  entityId: bigint;
  /** Aksi semantik, mis. `po.approved`, `deposit.forfeited`. */
  action: string;
  before?: unknown;
  after?: unknown;
  note?: string;
  /** Koreksi data: entri baru yang menunjuk entri lama (log lama tidak pernah diubah). */
  correctsLogId?: bigint;
}

@Injectable()
export class ActivityLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  /**
   * Tulis satu entri append-only. Berikan `tx` agar entri ikut transaksi bisnis yang sama (commit/rollback bersama).
   * Memanggil ini menandai request sebagai sudah tercatat, sehingga interceptor tidak menulis entri generik kedua.
   */
  async record(input: RecordInput, tx?: DbTx) {
    const ctx = requestContext.get();
    if (ctx) ctx.activityLogged = true;
    const db: DbTx = tx ?? this.prisma.client;
    const changed =
      input.before !== undefined && input.after !== undefined
        ? diff(input.before, input.after)
        : undefined;
    return db.activityLog.create({
      data: {
        occurredAt: this.clock.now(),
        userId: ctx?.userId,
        requestId: ctx?.requestId,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        beforeData: changed
          ? (changed.before as Prisma.InputJsonValue)
          : sanitize(input.before),
        afterData: changed
          ? (changed.after as Prisma.InputJsonValue)
          : sanitize(input.after),
        note: input.note,
        correctsLogId: input.correctsLogId,
      },
    });
  }

  /** Service memanggil ini sebelum mengubah data agar interceptor bisa menghitung diff before/after. */
  captureBefore(before: unknown) {
    const ctx = requestContext.get();
    if (ctx) ctx.before = before;
  }
}
