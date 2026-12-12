import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { AppAbility } from '../../common/authz/ability.factory';
import { canUnrestricted } from '../../common/authz/accessible';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';

const EXPIRING_WITHIN_DAYS = 90;
const ATTENTION_LIMIT_PER_KIND = 5;
const CLOSED_TASK = ['selesai', 'batal'];
/** Task terbuka yang terlambat (dihitung sistem) atau sedang menunggu/revisi: butuh penyebab (FR-TK-03). */
const DELAYED = {
  status: { notIn: CLOSED_TASK },
  OR: [
    { isOverdue: true },
    { status: { in: ['menunggu_klien', 'menunggu_internal', 'revisi'] } },
  ],
};
const OPEN_INVOICE = ['terbit', 'menunggu', 'sebagian', 'terlambat'];
const IN_PRODUCTION = ['produksi', 'tertunda'];
const OPEN_COMPLAINT = ['baru', 'investigasi', 'menunggu_klien'];
/** Deposit yang masih dipegang perusahaan atas nama klien (belum kembali, belum menjadi hak perusahaan). */
const DEPOSIT_HELD = [
  'diterima',
  'ditahan',
  'dalam_pemeriksaan',
  'siap_kembali',
];
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Dashboard Direktur (BRD §25). Hanya memuat angka dari modul yang sudah ada; produksi, invoice, Deposit, dan komplain
 * menyusul bersama modulnya. "Terlambat" memakai `tasks.is_overdue` yang dihitung Deadline Engine.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
  ) {}

  /** `read Dashboard` dimiliki semua peran (scope terbatas); ringkasan seluruh perusahaan hanya untuk yang `update` tanpa batas. */
  private assertDirector(ability: AppAbility) {
    if (!canUnrestricted(ability, 'update', 'Dashboard'))
      throw new ForbiddenException('Dashboard ini hanya untuk Direktur.');
  }

  async director(ability: AppAbility) {
    this.assertDirector(ability);
    const db = this.prisma.client;
    const today = this.clock.today();
    const limit = new Date(today.getTime() + EXPIRING_WITHIN_DAYS * 86_400_000);
    const warnDays = await this.settings.get<number>(
      'dashboard.deadline_warning_days',
      60,
    );
    const bpomWarnUntil = new Date(today.getTime() + warnDays * 86_400_000);
    const openTask = { status: { notIn: CLOSED_TASK } };
    const expiring = {
      signStatus: 'ditandatangani',
      endDate: { gte: today, lte: limit },
    };

    const [
      activeClients,
      leadClients,
      activeProducts,
      productsAwaitingClient,
      activeProjects,
      projectsInIntake,
      openTasks,
      overdueTasks,
      agreementsAwaitingApproval,
      agreementsExpiring,
      overdueList,
      reviewList,
      expiringList,
      activePurchaseOrders,
      poApprovalList,
      delayGroups,
      noReasonDelayed,
      productionsInProgress,
      bpomNearDeadline,
      unpaidInvoices,
      depositHeld,
      openComplaints,
    ] = await Promise.all([
      db.client.count({ where: { relationshipStatus: 'aktif' } }),
      db.client.count({ where: { relationshipStatus: 'lead' } }),
      db.product.count({ where: { sampleStatus: { not: 'batal' } } }),
      db.product.count({ where: { sampleStatus: 'menunggu' } }),
      db.project.count({
        where: { status: { notIn: ['selesai', 'diakhiri'] } },
      }),
      db.project.count({
        where: {
          intakeStatus: { in: ['lead_baru', 'pemeriksaan', 'menunggu_dok'] },
        },
      }),
      db.task.count({ where: openTask }),
      db.task.count({ where: { ...openTask, isOverdue: true } }),
      db.agreement.count({ where: { signStatus: 'review' } }),
      db.agreement.count({ where: expiring }),
      db.task.findMany({
        where: { ...openTask, isOverdue: true },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
        take: ATTENTION_LIMIT_PER_KIND,
        select: { id: true, title: true, startDate: true },
      }),
      db.agreement.findMany({
        where: { signStatus: 'review' },
        orderBy: { id: 'asc' },
        take: ATTENTION_LIMIT_PER_KIND,
        select: { id: true, agreementNo: true },
      }),
      db.agreement.findMany({
        where: expiring,
        orderBy: { endDate: 'asc' },
        take: ATTENTION_LIMIT_PER_KIND,
        select: { id: true, agreementNo: true, endDate: true },
      }),
      db.purchaseOrder.count({ where: { status: 'aktif' } }),
      // Keputusan Direktur: persetujuan PO dan keputusan pembatalan (BRD §25)
      db.purchaseOrder.findMany({
        where: { status: { in: ['menunggu_approval', 'dalam_pembatalan'] } },
        orderBy: { id: 'asc' },
        take: ATTENTION_LIMIT_PER_KIND,
        select: { id: true, poNo: true, status: true },
      }),
      // Sebaran penyebab keterlambatan per pihak (BRD §23): klien, perusahaan, eksternal
      db.task.groupBy({
        by: ['delayReasonId'],
        where: { ...DELAYED, delayReasonId: { not: null } },
        _count: { _all: true },
      }),
      db.task.count({ where: { ...DELAYED, delayReasonId: null } }),
      // BRD §25: produksi berjalan, BPOM mendekati tenggat, invoice belum lunas, Deposit dikuasai, komplain
      db.productionBatch.count({ where: { status: { in: IN_PRODUCTION } } }),
      db.deadline.count({
        where: {
          status: { in: ['berjalan', 'terlewat'] },
          rule: { code: 'DL-01' },
          dueDate: { lte: bpomWarnUntil },
        },
      }),
      db.invoice.count({ where: { status: { in: OPEN_INVOICE } } }),
      db.deposit.aggregate({
        where: { status: { in: DEPOSIT_HELD } },
        _sum: { amount: true },
      }),
      db.complaint.count({ where: { status: { in: OPEN_COMPLAINT } } }),
    ]);
    const parties = await db.delayReason.findMany({
      select: { id: true, party: true },
    });
    const partyOf = new Map(parties.map((r) => [r.id, r.party]));
    const delayByParty = {
      klien: 0,
      perusahaan: 0,
      eksternal: 0,
      tanpaPenyebab: noReasonDelayed,
    };
    for (const g of delayGroups) {
      const party = partyOf.get(g.delayReasonId!) as
        'klien' | 'perusahaan' | 'eksternal' | undefined;
      if (party && party in delayByParty) delayByParty[party] += g._count._all;
    }

    return {
      generatedAt: this.clock.now().toISOString(),
      expiringWithinDays: EXPIRING_WITHIN_DAYS,
      counts: {
        activeClients,
        leadClients,
        activeProducts,
        productsAwaitingClient,
        activeProjects,
        projectsInIntake,
        openTasks,
        overdueTasks,
        agreementsAwaitingApproval,
        agreementsExpiring,
        activePurchaseOrders,
        productionsInProgress,
        bpomNearDeadline,
        unpaidInvoices,
        openComplaints,
      },
      /** Total Deposit yang masih dikuasai perusahaan (string desimal). */
      depositHeldTotal: (
        depositHeld._sum.amount ?? new Prisma.Decimal(0)
      ).toFixed(2),
      delayByParty,
      attention: [
        ...overdueList.map((t) => ({
          kind: 'task_overdue' as const,
          title: t.title,
          detail: 'Tugas terlambat',
          date: day(t.startDate),
          ref: { type: 'tasks', id: String(t.id) },
        })),
        ...reviewList.map((a) => ({
          kind: 'agreement_review' as const,
          title: a.agreementNo,
          detail: 'Perjanjian menunggu persetujuan Direktur',
          date: null,
          ref: { type: 'agreements', id: String(a.id) },
        })),
        ...poApprovalList.map((po) => ({
          kind: 'po_decision' as const,
          title: po.poNo,
          detail:
            po.status === 'dalam_pembatalan'
              ? 'PO menunggu keputusan pembatalan Direktur'
              : 'PO menunggu persetujuan Direktur',
          date: null,
          ref: { type: 'purchase_orders', id: String(po.id) },
        })),
        ...expiringList.map((a) => ({
          kind: 'agreement_expiring' as const,
          title: a.agreementNo,
          detail: `Perjanjian berakhir dalam ${EXPIRING_WITHIN_DAYS} hari`,
          date: day(a.endDate),
          ref: { type: 'agreements', id: String(a.id) },
        })),
      ],
    };
  }
}
