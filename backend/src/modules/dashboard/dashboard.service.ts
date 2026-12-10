import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AppAbility } from '../../common/authz/ability.factory';
import { canUnrestricted } from '../../common/authz/accessible';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';

const EXPIRING_WITHIN_DAYS = 90;
const ATTENTION_LIMIT_PER_KIND = 5;
const CLOSED_TASK = ['selesai', 'batal'];
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Dashboard Direktur (BRD §25). Hanya memuat angka dari modul yang sudah ada; PO, produksi, invoice, Deposit, BPOM,
 * dan komplain menyusul bersama modulnya. "Terlambat" memakai `tasks.is_overdue`, yang akan diisi Deadline Engine
 * (Fase 3), jadi sampai saat itu nilainya 0.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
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
    ]);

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
      },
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
