import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import type { DbTx } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { HolidayCalendarService } from '../../common/time/holiday-calendar.service';
import { computeDueDate } from './deadline-calc';

export interface OpenDeadlineInput {
  ruleCode: string;
  entityType: string;
  entityId: bigint;
  /** Tanggal peristiwa. Kosong -> tidak ada deadline (BR-05), bukan estimasi dari now(). */
  eventDate: Date | null | undefined;
  clauseId?: bigint;
  sourceDocId?: bigint;
}

const OPEN = ['berjalan', 'terlewat'];

/**
 * Deadline Engine (BE spec §7). Dipanggil modul lain di dalam transaksi bisnis mereka saat peristiwa terjadi
 * (BPOM terbit, produksi siap, serah terima, dst.). Modul pemanggil menentukan tanggal peristiwa; engine hanya
 * menghitung, menyimpan, menghitung ulang, dan menutup.
 */
@Injectable()
export class DeadlineEngine {
  constructor(
    private readonly calendar: HolidayCalendarService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  /**
   * Buat deadline, atau hitung ulang bila untuk (rule, entitas) sudah ada yang terbuka (koreksi tanggal peristiwa).
   * Mengembalikan `null` bila deadline tidak dibuat: tanpa tanggal peristiwa, rule nonaktif/tidak ada, atau angka rule kosong.
   */
  async open(tx: DbTx, input: OpenDeadlineInput) {
    if (!input.eventDate) return null;
    const rule = await tx.deadlineRule.findFirst({
      where: { code: input.ruleCode, isActive: true },
    });
    if (!rule) return null;
    const calc = await this.calendar.calculator();
    const dueDate = computeDueDate(rule, input.eventDate, calc);
    if (!dueDate) return null;

    const existing = await tx.deadline.findFirst({
      where: {
        ruleId: rule.id,
        entityType: input.entityType,
        entityId: input.entityId,
        status: { in: OPEN },
      },
    });
    if (existing) {
      return this.applyDates(tx, existing, input.eventDate, dueDate, null);
    }
    const created = await tx.deadline.create({
      data: {
        ruleId: rule.id,
        clauseId: input.clauseId,
        sourceDocId: input.sourceDocId,
        entityType: input.entityType,
        entityId: input.entityId,
        eventDate: input.eventDate,
        dueDate,
        status: dueDate < this.clock.today() ? 'terlewat' : 'berjalan',
      },
    });
    await this.activity.record(
      {
        entityType: 'deadlines',
        entityId: created.id,
        action: 'deadline.created',
        after: created,
      },
      tx,
    );
    return created;
  }

  /** Koreksi tanggal peristiwa: hitung ulang `due_date`; nilai lama tercatat di activity log (§7.3). */
  async reschedule(tx: DbTx, id: bigint, eventDate: Date, note: string | null) {
    const dl = await tx.deadline.findFirst({
      where: { id },
      include: { rule: true },
    });
    if (!dl) return notFound('Deadline');
    this.assertOpen(dl);
    const dueDate = computeDueDate(
      dl.rule,
      eventDate,
      await this.calendar.calculator(),
    );
    if (!dueDate)
      throw new BusinessRuleError(
        'DEADLINE_RULE_INCOMPLETE',
        'Aturan deadline ini belum punya angka, jadi tanggal jatuh tempo tidak dapat dihitung.',
        [
          {
            code: 'DEADLINE_RULE_INCOMPLETE',
            message: `Rule ${dl.rule.code} belum diisi.`,
          },
        ],
      );
    return this.applyDates(tx, dl, eventDate, dueDate, note);
  }

  private async applyDates(
    tx: DbTx,
    dl: { id: bigint; eventDate: Date; dueDate: Date; status: string },
    eventDate: Date,
    dueDate: Date,
    note: string | null,
  ) {
    if (
      dl.eventDate.getTime() === eventDate.getTime() &&
      dl.dueDate.getTime() === dueDate.getTime()
    )
      return tx.deadline.findFirstOrThrow({ where: { id: dl.id } });
    const status = dueDate < this.clock.today() ? 'terlewat' : 'berjalan';
    const after = await tx.deadline.update({
      where: { id: dl.id },
      data: { eventDate, dueDate, status },
    });
    await this.activity.record(
      {
        entityType: 'deadlines',
        entityId: dl.id,
        action: 'deadline.rescheduled',
        before: {
          eventDate: dl.eventDate,
          dueDate: dl.dueDate,
          status: dl.status,
        },
        after: { eventDate, dueDate, status },
        note: note ?? undefined,
      },
      tx,
    );
    return after;
  }

  /** Tutup karena kewajiban dipenuhi. Boleh dari `terlewat` (dipenuhi terlambat; tercatat lewat `fulfilledAt` > `dueDate`). */
  async fulfil(tx: DbTx, id: bigint, note?: string) {
    const dl = await tx.deadline.findFirst({ where: { id } });
    if (!dl) return notFound('Deadline');
    this.assertOpen(dl);
    const after = await tx.deadline.update({
      where: { id },
      data: { status: 'terpenuhi', fulfilledAt: this.clock.now() },
    });
    await this.activity.record(
      {
        entityType: 'deadlines',
        entityId: id,
        action: 'deadline.fulfilled',
        before: { status: dl.status },
        after: { status: 'terpenuhi' },
        note,
      },
      tx,
    );
    return after;
  }

  /** Dipanggil saat task selesai: menutup deadline-nya bila masih terbuka; deadline yang sudah ditutup dibiarkan. */
  async fulfilIfOpen(tx: DbTx, id: bigint, note?: string) {
    const dl = await tx.deadline.findFirst({
      where: { id, status: { in: OPEN } },
      select: { id: true },
    });
    if (dl) await this.fulfil(tx, id, note);
  }

  /** Tutup semua deadline terbuka sebuah rule pada entitas (mis. `production.started` menutup DL-01). */
  async fulfilByEntity(
    tx: DbTx,
    ruleCode: string,
    entityType: string,
    entityId: bigint,
  ) {
    const rows = await tx.deadline.findMany({
      where: {
        entityType,
        entityId,
        status: { in: OPEN },
        rule: { code: ruleCode },
      },
      select: { id: true },
    });
    for (const r of rows) await this.fulfil(tx, r.id);
    return rows.length;
  }

  /** Batalkan karena peristiwa pemicunya gugur. Alasan wajib. */
  async cancel(tx: DbTx, id: bigint, reason: string) {
    const dl = await tx.deadline.findFirst({ where: { id } });
    if (!dl) return notFound('Deadline');
    this.assertOpen(dl);
    const after = await tx.deadline.update({
      where: { id },
      data: { status: 'dibatalkan' },
    });
    await this.activity.record(
      {
        entityType: 'deadlines',
        entityId: id,
        action: 'deadline.cancelled',
        before: { status: dl.status },
        after: { status: 'dibatalkan' },
        note: reason,
      },
      tx,
    );
    return after;
  }

  private assertOpen(dl: { id: bigint; status: string }) {
    if (!OPEN.includes(dl.status))
      throw new BusinessRuleError(
        'DEADLINE_CLOSED',
        'Deadline yang sudah ditutup tidak dapat diubah.',
        [
          {
            code: 'DEADLINE_CLOSED',
            message: `Deadline berstatus "${dl.status}".`,
            ref: { type: 'deadlines', id: String(dl.id) },
          },
        ],
      );
  }
}
