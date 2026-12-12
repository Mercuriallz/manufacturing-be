import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { ApprovalsService } from '../approvals/approvals.service';
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { day, err, notify } from '../finance/finance.util';
import {
  CreateLegalNoticeDto,
  ListLegalNoticesDto,
  UpdateLegalNoticeDto,
} from './legal-notices.dto';
import {
  APPROVAL_TYPE,
  EVENT_RULE,
  FM_TRIGGER_RULE,
  INVENTORY_RULE,
  LegalNoticeCtx,
  LegalNoticeStatus,
  NOTICE_PERIOD_RULE,
  NoticeType,
} from './legal-notices.state';

const DAY_MS = 86_400_000;
const FINAL = ['selesai', 'batal'];
const OPEN_PO = [
  'draft',
  'verifikasi',
  'menunggu_approval',
  'menunggu_ttd_klien',
  'aktif',
  'dalam_pembatalan',
];
const OPEN_INVOICE = ['terbit', 'menunggu', 'sebagian', 'terlambat'];
const TYPE_LABEL: Record<string, string> = {
  teguran: 'Teguran',
  force_majeure: 'Force Majeure',
  pengakhiran: 'Pengakhiran kerja sama',
};

const include = {
  agreement: {
    select: {
      id: true,
      agreementNo: true,
      project: {
        select: {
          id: true,
          clientId: true,
          client: { select: { legalName: true } },
        },
      },
    },
  },
  picUser: { select: { id: true, name: true } },
  approvalRequest: { select: { id: true, status: true, currentStep: true } },
} satisfies Prisma.LegalNoticeInclude;

type Row = Prisma.LegalNoticeGetPayload<{ include: typeof include }>;

/**
 * Surat dan peristiwa hukum pada perjanjian (BRD §27, §35): teguran (DL-10), Force Majeure (DL-08, pemicu DL-09), dan
 * pengakhiran kerja sama (masa pemberitahuan DL-07, instruksi sisa kemasan DL-06). Surat disusun Legal, disetujui
 * Direktur (BR-16), baru kemudian tanggal kirim/terima dicatat sebagai tanggal peristiwa; tanpa tanggal itu tidak ada
 * deadline (BR-05). Status hanya lewat transisi.
 */
@Injectable()
export class LegalNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
    private readonly deadlines: DeadlineEngine,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'LegalNotice',
    ) as Prisma.LegalNoticeWhereInput;
  }

  /** Angka rule (mis. 180 hari DL-07, 60 hari DL-09) dari konfigurasi, bukan konstanta. */
  private async ruleAmount(db: DbTx | PrismaService['client'], code: string) {
    const r = await db.deadlineRule.findFirst({
      where: { code },
      select: { amount: true },
    });
    return r?.amount ?? null;
  }

  private async present(row: Row, detail = false) {
    const db = this.prisma.client;
    const type = row.noticeType as NoticeType;
    const ruleCode =
      EVENT_RULE[type] ?? (row.inventoryDate ? INVENTORY_RULE : null);
    const dl = await db.deadline.findFirst({
      where: {
        entityType: 'legal_notices',
        entityId: row.id,
        ...(ruleCode ? { rule: { code: ruleCode } } : { id: -1n }),
      },
      orderBy: { id: 'desc' },
      select: { dueDate: true, status: true, rule: { select: { code: true } } },
    });
    const noticeDays = await this.ruleAmount(db, NOTICE_PERIOD_RULE);
    const fmDays = await this.ruleAmount(db, FM_TRIGGER_RULE);
    const today = this.clock.today();
    const runningDays =
      type === 'force_majeure' && row.eventDate && row.status === 'berjalan'
        ? Math.round((today.getTime() - row.eventDate.getTime()) / DAY_MS)
        : null;
    const base = {
      ...row,
      typeLabel: TYPE_LABEL[type],
      isOpen: !FINAL.includes(row.status),
      deadline: dl
        ? { ruleCode: dl.rule.code, dueDate: dl.dueDate, status: dl.status }
        : null,
      /** Pengakhiran: masa pemberitahuan minimum (DL-07) dan tanggal efektif paling cepat. */
      noticeDays: type === 'pengakhiran' ? noticeDays : null,
      /** Force Majeure berlangsung lebih lama dari batas DL-09: hak pengakhiran muncul (pemicu, bukan tenggat). */
      fmDaysRunning: runningDays,
      terminationRightTriggered:
        runningDays !== null && fmDays !== null ? runningDays > fmDays : false,
      obligations: null as null | Awaited<
        ReturnType<LegalNoticesService['obligations']>
      >,
    };
    if (detail && type === 'pengakhiran')
      base.obligations = await this.obligations(row.agreement.id);
    return base;
  }

  /** Daftar PO yang masih berjalan dan invoice belum lunas pada perjanjian (BRD §35 butir 5–6). Dihitung, bukan disimpan. */
  async obligations(agreementId: bigint) {
    const db = this.prisma.client;
    const pos = await db.purchaseOrder.findMany({
      where: { agreementId, deletedAt: null, status: { in: OPEN_PO } },
      orderBy: { id: 'asc' },
      select: { id: true, poNo: true, status: true },
    });
    const invoices = await db.invoice.findMany({
      where: {
        po: { agreementId },
        deletedAt: null,
        status: { in: OPEN_INVOICE },
      },
      orderBy: { id: 'asc' },
      select: { id: true, invoiceNo: true, status: true, outstanding: true },
    });
    return {
      openPurchaseOrders: pos.map((p) => ({
        id: String(p.id),
        poNo: p.poNo,
        status: p.status,
      })),
      unpaidInvoices: invoices.map((i) => ({
        id: String(i.id),
        invoiceNo: i.invoiceNo,
        status: i.status,
        outstanding: i.outstanding.toFixed(2),
      })),
    };
  }

  async list(q: ListLegalNoticesDto, ability: AppAbility) {
    const filters: Prisma.LegalNoticeWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.agreementId) filters.push({ agreementId: BigInt(q.agreementId) });
    if (q.noticeType) filters.push({ noticeType: q.noticeType });
    if (q.status) filters.push({ status: q.status });
    if (q.open === '1') filters.push({ status: { notIn: FINAL } });
    if (q.open === '0') filters.push({ status: { in: FINAL } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.legalNotice.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.legalNotice.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.present(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.legalNotice.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Surat hukum');
    return this.present(row, true);
  }

  private async lock(tx: DbTx, id: bigint) {
    await tx.$queryRaw`SELECT id FROM legal_notices WHERE id = ${id} FOR UPDATE`;
  }

  async create(dto: CreateLegalNoticeDto, user: AuthUser) {
    return this.prisma.client.$transaction(async (tx) => {
      const agreement = await tx.agreement.findFirst({
        where: { id: BigInt(dto.agreementId), deletedAt: null },
        select: { id: true, signStatus: true },
      });
      if (!agreement) return notFound('Perjanjian');
      if (agreement.signStatus !== 'ditandatangani')
        throw err(
          'AGREEMENT_NOT_SIGNED',
          'Surat teguran, Force Majeure, atau pengakhiran hanya untuk perjanjian yang sudah ditandatangani.',
          { type: 'agreements', id: String(agreement.id) },
        );
      const row = await tx.legalNotice.create({
        data: {
          agreementId: agreement.id,
          noticeType: dto.noticeType,
          description: dto.description,
          picUserId: user.id,
          status: 'draft',
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'legal_notices',
          entityId: row.id,
          action: 'legal_notice.created',
          after: {
            agreementId: agreement.id,
            type: dto.noticeType,
            by: user.id,
          },
        },
        tx,
      );
      return this.present(row, true);
    });
  }

  /**
   * Uraian hanya saat draft; tanggal peristiwa dan tanggal efektif sebelum dicatat (draft/disetujui); inventarisasi saat
   * berjalan; hasil penyelesaian saat berjalan/inventarisasi.
   */
  async update(
    id: bigint,
    dto: UpdateLegalNoticeDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.lock(tx, id);
      const before = await tx.legalNotice.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Surat hukum');
      const here = { type: 'legal_notices', id: String(id) };
      if (FINAL.includes(before.status))
        throw err(
          'NOTICE_FINAL',
          'Entri yang sudah selesai atau batal tidak dapat diubah.',
          here,
        );
      const type = before.noticeType as NoticeType;
      const st = before.status;
      const guard = (field: string, ok: boolean, label: string) => {
        if (field !== undefined && !ok)
          throw err(
            'NOTICE_FIELD_LOCKED',
            `${label} tidak dapat diubah pada status "${st}".`,
            here,
          );
      };
      guard(
        dto.description as string,
        dto.description === undefined || st === 'draft',
        'Uraian',
      );
      const dates =
        dto.eventDate !== undefined || dto.effectiveDate !== undefined;
      if (dates && !['draft', 'disetujui'].includes(st))
        throw err(
          'NOTICE_FIELD_LOCKED',
          `Tanggal peristiwa/efektif tidak dapat diubah pada status "${st}".`,
          here,
        );
      if (dto.effectiveDate !== undefined && type !== 'pengakhiran')
        throw err(
          'NOTICE_FIELD_LOCKED',
          'Tanggal efektif hanya untuk pengakhiran kerja sama.',
          here,
        );
      if (dto.inventoryDate !== undefined) {
        if (type !== 'pengakhiran')
          throw err(
            'NOTICE_FIELD_LOCKED',
            'Inventarisasi hanya untuk pengakhiran kerja sama.',
            here,
          );
        if (st !== 'berjalan')
          throw err(
            'NOTICE_FIELD_LOCKED',
            'Tanggal inventarisasi diisi saat pengakhiran berjalan.',
            here,
          );
      }
      if (
        dto.resolution !== undefined &&
        !['berjalan', 'inventarisasi'].includes(st)
      )
        throw err(
          'NOTICE_FIELD_LOCKED',
          `Hasil penyelesaian tidak dapat diubah pada status "${st}".`,
          here,
        );

      const today = this.clock.today();
      const eventDate = dto.eventDate ? day(dto.eventDate) : dto.eventDate;
      if (eventDate && eventDate > today)
        throw err(
          'EVENT_DATE_IN_FUTURE',
          'Tanggal peristiwa tidak boleh di masa depan.',
          here,
        );
      const inventoryDate = dto.inventoryDate
        ? day(dto.inventoryDate)
        : dto.inventoryDate;
      if (inventoryDate && inventoryDate > today)
        throw err(
          'EVENT_DATE_IN_FUTURE',
          'Tanggal inventarisasi tidak boleh di masa depan.',
          here,
        );
      if (inventoryDate && before.eventDate && inventoryDate < before.eventDate)
        throw err(
          'INVENTORY_BEFORE_NOTICE',
          'Inventarisasi tidak boleh sebelum tanggal pemberitahuan.',
          here,
        );

      const row = await tx.legalNotice.update({
        where: { id },
        data: {
          description: dto.description,
          eventDate,
          effectiveDate: dto.effectiveDate
            ? day(dto.effectiveDate)
            : dto.effectiveDate,
          inventoryDate,
          resolution: dto.resolution,
        },
        include,
      });
      await this.activity.record(
        {
          entityType: 'legal_notices',
          entityId: id,
          action: 'legal_notice.updated',
          before: {
            eventDate: before.eventDate,
            effectiveDate: before.effectiveDate,
            inventoryDate: before.inventoryDate,
          },
          after: { by: user.id, ...dto },
        },
        tx,
      );
      return this.present(row, true);
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.legalNotice.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Surat hukum');
    await this.lock(tx, id);
    const n = await tx.legalNotice.findFirstOrThrow({ where: { id } });
    const documentCount = await tx.documentLink.count({
      where: { entityType: 'legal_notices', entityId: id, deletedAt: null },
    });
    const noticeDays = await this.ruleAmount(tx, NOTICE_PERIOD_RULE);
    const ctx: LegalNoticeCtx = {
      noticeId: id,
      type: n.noticeType as NoticeType,
      description: n.description,
      eventDate: n.eventDate,
      effectiveDate: n.effectiveDate,
      inventoryDate: n.inventoryDate,
      resolution: n.resolution,
      documentCount,
      noticeDays,
    };
    return {
      status: n.status as LegalNoticeStatus,
      ctx,
      record: n as unknown as Record<string, unknown>,
    };
  }

  private async cancelOpenDeadlines(tx: DbTx, id: bigint, reason: string) {
    const open = await tx.deadline.findMany({
      where: {
        entityType: 'legal_notices',
        entityId: id,
        status: { in: ['berjalan', 'terlewat'] },
      },
      select: { id: true },
    });
    for (const d of open) await this.deadlines.cancel(tx, d.id, reason);
  }

  /** Efek samping transisi di transaksi yang sama; satu-satunya tempat kolom status berubah. */
  async persistTransition(
    id: bigint,
    to: LegalNoticeStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, user } = input;
    const note = input.note?.trim();
    const n = await tx.legalNotice.findFirstOrThrow({ where: { id } });
    const type = n.noticeType as NoticeType;
    const key = { entityType: 'legal_notices', entityId: id };
    const here = { type: 'legal_notices', id: String(id) };
    const data: Prisma.LegalNoticeUncheckedUpdateInput = { status: to };
    const label = TYPE_LABEL[type];

    switch (action) {
      case 'submit': {
        const req = await this.approvals.submit(tx, {
          transactionType: APPROVAL_TYPE[type],
          ...key,
          proposerId: user.id,
        });
        data.approvalRequestId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'legal_notices', id },
          `${label}: surat menunggu persetujuan Direktur.`,
        );
        break;
      }
      case 'approve': {
        const { outcome } = await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: note,
          user,
        });
        if (outcome !== 'approved')
          throw err(
            'APPROVAL_STEP_PENDING',
            'Persetujuan surat belum final.',
            here,
          );
        await notify(
          tx,
          this.clock,
          { userId: n.picUserId },
          { type: 'legal_notices', id },
          `${label}: surat disetujui Direktur. Catat tanggal kirim/terima.`,
        );
        break;
      }
      case 'reject': {
        if (!note)
          throw err(
            'NOTE_REQUIRED',
            'Catatan wajib diisi untuk penolakan.',
            here,
          );
        await this.approvals.decide(tx, {
          ...key,
          decision: 'tolak',
          notes: note,
          user,
        });
        await notify(
          tx,
          this.clock,
          { userId: n.picUserId },
          { type: 'legal_notices', id },
          `${label}: surat dikembalikan Direktur: ${note}`,
        );
        break;
      }
      case 'record': {
        // BR-05: deadline dibuat dari tanggal peristiwa yang dicatat, bukan dari tanggal input.
        const rule = EVENT_RULE[type];
        if (rule) {
          const dl = await this.deadlines.open(tx, {
            ruleCode: rule,
            entityType: 'legal_notices',
            entityId: id,
            eventDate: n.eventDate,
          });
          if (dl)
            await notify(
              tx,
              this.clock,
              { userId: n.picUserId },
              { type: 'legal_notices', id },
              `${label}: batas tindak lanjut ${dl.dueDate.toISOString().slice(0, 10)}.`,
            );
        } else if (type === 'pengakhiran' && n.eventDate) {
          // Tanggal efektif: diisi Legal, atau dihitung dari pemberitahuan + masa pemberitahuan (DL-07).
          const days = await this.ruleAmount(tx, NOTICE_PERIOD_RULE);
          const effective =
            n.effectiveDate ??
            (days ? new Date(n.eventDate.getTime() + days * DAY_MS) : null);
          data.effectiveDate = effective;
          await tx.agreement.update({
            where: { id: n.agreementId },
            data: {
              terminationNoticeDate: n.eventDate,
              terminationEffectiveDate: effective,
            },
          });
          await notify(
            tx,
            this.clock,
            { role: 'CS' },
            { type: 'legal_notices', id },
            'Pengakhiran kerja sama dicatat: koordinasikan penyelesaian dengan klien.',
          );
          await notify(
            tx,
            this.clock,
            { role: 'OPS' },
            { type: 'legal_notices', id },
            'Pengakhiran kerja sama dicatat: inventarisasi produk dan kemasan.',
          );
        }
        break;
      }
      case 'record_inventory': {
        // DL-06: 30 Hari Kalender sejak tanggal inventarisasi.
        const dl = await this.deadlines.open(tx, {
          ruleCode: INVENTORY_RULE,
          entityType: 'legal_notices',
          entityId: id,
          eventDate: n.inventoryDate,
        });
        await notify(
          tx,
          this.clock,
          { role: 'CS' },
          { type: 'legal_notices', id },
          dl
            ? `Inventarisasi tercatat: instruksi klien atas sisa kemasan paling lambat ${dl.dueDate.toISOString().slice(0, 10)}.`
            : 'Inventarisasi tercatat: minta instruksi klien atas sisa kemasan.',
        );
        break;
      }
      case 'complete': {
        data.resolvedDate = this.clock.today();
        for (const code of [EVENT_RULE[type], INVENTORY_RULE])
          if (code)
            await this.deadlines.fulfilByEntity(tx, code, 'legal_notices', id);
        break;
      }
      case 'cancel': {
        if (!note)
          throw err('NOTE_REQUIRED', 'Alasan pembatalan wajib diisi.', here);
        data.resolution = note;
        data.resolvedDate = this.clock.today();
        await this.cancelOpenDeadlines(tx, id, note);
        break;
      }
      default:
        break;
    }
    return tx.legalNotice.update({ where: { id }, data });
  }
}
