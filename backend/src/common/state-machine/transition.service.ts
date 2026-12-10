import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../audit/activity-log.service';
import type { AuthUser } from '../auth/auth.types';
import { AbilityFactory } from '../authz/ability.factory';
import { DbTx, PrismaService } from '../prisma/prisma.service';
import type { Machine } from './machine';

/** Yang harus disediakan modul untuk entitas berstatus. */
export interface TransitionTarget<S extends string, C> {
  /** Nama tabel (konvensi activity_logs.entity_type). */
  entityType: string;
  /** Subject CASL (nama model), dipakai untuk izin `read` pada available-transitions. */
  subject: string;
  machine: Machine<S, C>;
  /** Muat status + konteks guard. Lempar NotFoundException bila tidak ada. Dalam transaksi `tx`. */
  load(id: bigint, tx: DbTx): Promise<{ status: S; ctx: C }>;
  /** Tulis status baru (dan efek samping pada tabel yang sama). Satu-satunya tempat kolom status berubah. */
  persist(
    id: bigint,
    to: S,
    tx: DbTx,
    input: { action: string; note?: string },
  ): Promise<unknown>;
}

@Injectable()
export class TransitionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilities: AbilityFactory,
    private readonly activity: ActivityLogService,
  ) {}

  async available<S extends string, C>(
    target: TransitionTarget<S, C>,
    id: bigint,
    user: AuthUser,
  ) {
    const ability = await this.abilities.build(user);
    const { status, ctx } = await target.load(id, this.prisma.client);
    return {
      status,
      transitions: await target.machine.available(status, ctx, ability),
    };
  }

  /** Jalankan transisi dalam satu transaksi: guard → persist → activity log semantik (`<entityType>.<action>`). */
  async execute<S extends string, C>(
    target: TransitionTarget<S, C>,
    id: bigint,
    action: string,
    note: string | undefined,
    user: AuthUser,
  ) {
    const ability = await this.abilities.build(user);
    return this.prisma.client.$transaction(async (tx) => {
      const { status, ctx } = await target.load(id, tx);
      const to = await target.machine.resolve(status, action, ctx, ability);
      const entity = await target.persist(id, to, tx, { action, note });
      await this.activity.record(
        {
          entityType: target.entityType,
          entityId: id,
          action: `${target.entityType}.${action}`,
          before: { status },
          after: { status: to },
          note,
        },
        tx,
      );
      return { id, from: status, to, entity };
    });
  }
}
