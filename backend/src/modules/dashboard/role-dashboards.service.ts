import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import {
  accessibleWhere,
  canUnrestricted,
} from '../../common/authz/accessible';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import type { Prisma } from '../../generated/prisma/client';
import { OPEN_BPOM_STATUSES } from '../bpom/bpom.state';
import { ApprovalsService } from '../approvals/approvals.service';
import { PlanningService } from '../inventory/planning.service';

const EXPIRING_WITHIN_DAYS = 90;
const LIST_LIMIT = 8;
const CLOSED_TASK = ['selesai', 'batal'];
const STOCK_REF: Record<string, string> = {
  raw_material: 'raw_materials',
  packaging: 'packaging_items',
};
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Bagian BRD §26–28 yang menunggu modulnya; dikirim ke UI supaya layar jujur soal apa yang belum ada. */
const WAITING = {
  cs: [
    'Jadwal produksi yang perlu diinformasikan',
    'Invoice yang perlu ditindaklanjuti',
    'Jadwal pengiriman atau pengambilan',
    'Komplain yang belum diselesaikan',
  ],
  legal: [
    'Pemberitahuan yang harus dikirim',
    'Teguran yang sedang berjalan',
    'Kewajiban yang belum dipenuhi',
    'Pengakhiran kerja sama dan risiko wanprestasi',
    'Status penyelesaian Deposit dan kemasan setelah pengakhiran',
  ],
  ops: [
    'Jadwal produksi hari ini dan produksi berjalan',
    'Produksi terlambat',
    'Batch menunggu QC dan batch tidak lulus QC',
    'Produk siap diserahkan',
    'Persediaan produk jadi',
  ],
};

/**
 * Dashboard CS, Legal, dan Manager Operasional (BRD v1.0 §26–28). Hanya memuat angka dari modul yang sudah ada;
 * sisanya dilaporkan di `waitingModules`. Pemilik peran atau Direktur (dashboard seluruh perusahaan) boleh membuka.
 * Semua query lewat `accessibleWhere`, jadi angka mengikuti hak akses pemakai, bukan sekadar peran.
 */
@Injectable()
export class RoleDashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
    private readonly planning: PlanningService,
  ) {}

  private assert(user: AuthUser, ability: AppAbility, role: string) {
    if (
      !user.roles.includes(role) &&
      !canUnrestricted(ability, 'update', 'Dashboard')
    )
      throw new ForbiddenException(`Dashboard ini hanya untuk peran ${role}.`);
  }

  private w<T>(ability: AppAbility, subject: string) {
    return accessibleWhere(ability, 'read', subject) as T;
  }

  private base(ability: AppAbility) {
    return {
      client: this.w<Prisma.ClientWhereInput>(ability, 'Client'),
      product: this.w<Prisma.ProductWhereInput>(ability, 'Product'),
      project: this.w<Prisma.ProjectWhereInput>(ability, 'Project'),
      agreement: this.w<Prisma.AgreementWhereInput>(ability, 'Agreement'),
      task: this.w<Prisma.TaskWhereInput>(ability, 'Task'),
    };
  }

  private async approvalsWaitingMe(user: AuthUser, ability: AppAbility) {
    if (!ability.can('read', 'ApprovalRequest')) return 0;
    return this.prisma.client.approvalRequest.count({
      where: {
        AND: [
          this.w<Prisma.ApprovalRequestWhereInput>(ability, 'ApprovalRequest'),
          this.approvals.actionableWhere(user),
        ],
      },
    });
  }

  private openTask(extra: Prisma.TaskWhereInput = {}): Prisma.TaskWhereInput {
    return { status: { notIn: CLOSED_TASK }, ...extra };
  }

  async cs(user: AuthUser, ability: AppAbility) {
    this.assert(user, ability, 'CS');
    const db = this.prisma.client;
    const b = this.base(ability);
    const today = this.clock.today();
    const mine = this.openTask({ picUserId: user.id });
    const dueToday = this.openTask({
      picUserId: user.id,
      OR: [{ startDate: null }, { startDate: { lte: today } }],
    });
    const awaitingDocs: Prisma.ProjectWhereInput = {
      AND: [b.project, { intakeStatus: 'menunggu_dok' }],
    };
    const inBpom: Prisma.BpomNotificationWhereInput = {
      AND: [
        this.w<Prisma.BpomNotificationWhereInput>(ability, 'BpomNotification'),
        { status: { in: OPEN_BPOM_STATUSES } },
      ],
    };
    // PO yang sudah disetujui internal dan menunggu klien menandatangani (BRD §26)
    const awaitingClientPo: Prisma.PurchaseOrderWhereInput = {
      AND: [
        this.w<Prisma.PurchaseOrderWhereInput>(ability, 'PurchaseOrder'),
        { status: 'menunggu_ttd_klien' },
      ],
    };
    const awaitingSample: Prisma.ProductWhereInput = {
      AND: [b.product, { sampleStatus: 'menunggu' }],
    };
    const [
      newClients,
      clientsAwaitingDocuments,
      productsAwaitingSampleApproval,
      productsInDevelopment,
      myOpenTasks,
      followUpsToday,
      approvalsWaiting,
      followUps,
      docProjects,
      sampleProducts,
      productsInBpom,
      inBpomList,
      posAwaitingClient,
      awaitingPoList,
    ] = await Promise.all([
      db.client.count({
        where: { AND: [b.client, { relationshipStatus: 'lead' }] },
      }),
      db.project.count({ where: awaitingDocs }),
      db.product.count({ where: awaitingSample }),
      db.product.count({
        where: { AND: [b.product, { sampleStatus: 'pengembangan' }] },
      }),
      db.task.count({ where: { AND: [b.task, mine] } }),
      db.task.count({ where: { AND: [b.task, dueToday] } }),
      this.approvalsWaitingMe(user, ability),
      db.task.findMany({
        where: { AND: [b.task, dueToday] },
        orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
        take: LIST_LIMIT,
        select: {
          id: true,
          title: true,
          startDate: true,
          entityType: true,
          entityId: true,
        },
      }),
      db.project.findMany({
        where: awaitingDocs,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          name: true,
          client: { select: { id: true, legalName: true } },
        },
      }),
      db.product.findMany({
        where: awaitingSample,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          name: true,
          client: { select: { id: true, legalName: true } },
        },
      }),
      db.bpomNotification.count({ where: inBpom }),
      db.bpomNotification.findMany({
        where: inBpom,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          status: true,
          product: {
            select: { name: true, client: { select: { legalName: true } } },
          },
        },
      }),
      db.purchaseOrder.count({ where: awaitingClientPo }),
      db.purchaseOrder.findMany({
        where: awaitingClientPo,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          poNo: true,
          client: { select: { legalName: true } },
        },
      }),
    ]);
    return {
      generatedAt: this.clock.now().toISOString(),
      counts: {
        posAwaitingClient,
        productsInBpom,
        newClients,
        clientsAwaitingDocuments,
        productsAwaitingSampleApproval,
        productsInDevelopment,
        myOpenTasks,
        followUpsToday,
        approvalsWaiting,
      },
      followUps: followUps.map((t) => ({
        id: String(t.id),
        title: t.title,
        date: day(t.startDate),
        ref: { type: t.entityType, id: String(t.entityId) },
      })),
      awaitingDocuments: docProjects.map((p) => ({
        id: String(p.id),
        title: p.name,
        clientName: p.client.legalName,
        ref: { type: 'projects', id: String(p.id) },
      })),
      inBpom: inBpomList.map((n) => ({
        id: String(n.id),
        title: n.product.name,
        detail: n.status,
        clientName: n.product.client.legalName,
        ref: { type: 'bpom_notifications', id: String(n.id) },
      })),
      awaitingPo: awaitingPoList.map((po) => ({
        id: String(po.id),
        title: po.poNo,
        clientName: po.client.legalName,
        ref: { type: 'purchase_orders', id: String(po.id) },
      })),
      awaitingSample: sampleProducts.map((p) => ({
        id: String(p.id),
        title: p.name,
        clientName: p.client.legalName,
        ref: { type: 'products', id: String(p.id) },
      })),
      waitingModules: WAITING.cs,
    };
  }

  async legal(user: AuthUser, ability: AppAbility) {
    this.assert(user, ability, 'LEGAL');
    const db = this.prisma.client;
    const b = this.base(ability);
    const today = this.clock.today();
    const until = new Date(today.getTime() + EXPIRING_WITHIN_DAYS * 86_400_000);
    const expiring: Prisma.AgreementWhereInput = {
      AND: [
        b.agreement,
        { signStatus: 'ditandatangani', endDate: { gte: today, lte: until } },
      ],
    };
    // Legal memantau deadline yang menjadi tanggung jawab perannya; Direktur (dashboard perusahaan) melihat semuanya
    const openDl: Prisma.DeadlineWhereInput = {
      status: { in: ['berjalan', 'terlewat'] },
      ...(user.roles.includes('LEGAL') && {
        rule: { responsibleRoleId: { in: user.roleIds } },
      }),
    };
    const warnDays = await this.settings.get<number>(
      'dashboard.deadline_warning_days',
      60,
    );
    const warnUntil = new Date(today.getTime() + warnDays * 86_400_000);
    // PO yang menunggu pemeriksaan kesesuaian perjanjian oleh Legal (FR-PO-05, BRD §27)
    const poNeedsLegal: Prisma.PurchaseOrderWhereInput = {
      AND: [
        this.w<Prisma.PurchaseOrderWhereInput>(ability, 'PurchaseOrder'),
        { status: 'verifikasi', legalVerifiedAt: null },
      ],
    };
    const unsigned: Prisma.AgreementWhereInput = {
      AND: [b.agreement, { signStatus: { not: 'ditandatangani' } }],
    };
    const [
      agreementsExpiring,
      agreementsUnsigned,
      agreementsDraft,
      agreementsInReview,
      agreementsAwaitingSignature,
      myOpenTasks,
      approvalsWaiting,
      expiringList,
      unsignedList,
      openDeadlines,
      overdueDeadlines,
      firstProductionNear,
      deadlineList,
      posToVerify,
      posToVerifyList,
    ] = await Promise.all([
      db.agreement.count({ where: expiring }),
      db.agreement.count({ where: unsigned }),
      db.agreement.count({
        where: { AND: [b.agreement, { signStatus: 'draft' }] },
      }),
      db.agreement.count({
        where: { AND: [b.agreement, { signStatus: 'review' }] },
      }),
      db.agreement.count({
        where: { AND: [b.agreement, { signStatus: 'menunggu_ttd' }] },
      }),
      db.task.count({
        where: { AND: [b.task, this.openTask({ picUserId: user.id })] },
      }),
      this.approvalsWaitingMe(user, ability),
      db.agreement.findMany({
        where: expiring,
        orderBy: { endDate: 'asc' },
        take: LIST_LIMIT,
        select: { id: true, agreementNo: true, endDate: true },
      }),
      db.agreement.findMany({
        where: unsigned,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: { id: true, agreementNo: true, signStatus: true },
      }),
      db.deadline.count({ where: openDl }),
      db.deadline.count({
        where: { AND: [openDl, { dueDate: { lt: today } }] },
      }),
      db.deadline.count({
        where: {
          AND: [
            openDl,
            { rule: { code: 'DL-01' } },
            { dueDate: { lte: warnUntil } },
          ],
        },
      }),
      db.deadline.findMany({
        where: openDl,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        take: LIST_LIMIT,
        select: {
          id: true,
          dueDate: true,
          entityType: true,
          entityId: true,
          rule: { select: { code: true, name: true } },
        },
      }),
      db.purchaseOrder.count({ where: poNeedsLegal }),
      db.purchaseOrder.findMany({
        where: poNeedsLegal,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          poNo: true,
          client: { select: { legalName: true } },
        },
      }),
    ]);
    return {
      generatedAt: this.clock.now().toISOString(),
      expiringWithinDays: EXPIRING_WITHIN_DAYS,
      counts: {
        posToVerify,
        agreementsExpiring,
        agreementsUnsigned,
        agreementsDraft,
        agreementsInReview,
        agreementsAwaitingSignature,
        myOpenTasks,
        approvalsWaiting,
        openDeadlines,
        overdueDeadlines,
        firstProductionNear,
      },
      posToVerify: posToVerifyList.map((po) => ({
        id: String(po.id),
        title: po.poNo,
        clientName: po.client.legalName,
        detail: 'Menunggu verifikasi Legal',
        ref: { type: 'purchase_orders', id: String(po.id) },
      })),
      deadlineWarningDays: warnDays,
      deadlines: deadlineList.map((d) => ({
        id: String(d.id),
        title: d.rule.name,
        detail: d.rule.code,
        date: day(d.dueDate),
        ref: { type: d.entityType, id: String(d.entityId) },
      })),
      expiring: expiringList.map((a) => ({
        id: String(a.id),
        title: a.agreementNo,
        detail: 'Berakhir',
        date: day(a.endDate),
        ref: { type: 'agreements', id: String(a.id) },
      })),
      unsigned: unsignedList.map((a) => ({
        id: String(a.id),
        title: a.agreementNo,
        detail: a.signStatus,
        date: null,
        ref: { type: 'agreements', id: String(a.id) },
      })),
      waitingModules: WAITING.legal,
    };
  }

  async ops(user: AuthUser, ability: AppAbility) {
    this.assert(user, ability, 'OPS');
    const db = this.prisma.client;
    const b = this.base(ability);
    const open = this.openTask();
    const notReady: Prisma.ProductWhereInput = {
      AND: [b.product, { sampleStatus: { notIn: ['disetujui', 'batal'] } }],
    };
    const [
      productsReady,
      productsNotReady,
      projectsAwaitingFeasibility,
      openTasks,
      overdueTasks,
      approvalsWaiting,
      workload,
      notReadyList,
      stock,
    ] = await Promise.all([
      db.product.count({
        where: { AND: [b.product, { sampleStatus: 'disetujui' }] },
      }),
      db.product.count({ where: notReady }),
      db.project.count({
        where: { AND: [b.project, { intakeStatus: 'pemeriksaan' }] },
      }),
      db.task.count({ where: { AND: [b.task, open] } }),
      db.task.count({ where: { AND: [b.task, open, { isOverdue: true }] } }),
      this.approvalsWaitingMe(user, ability),
      db.task.groupBy({
        by: ['picUserId'],
        where: { AND: [b.task, open, { picUserId: { not: null } }] },
        _count: { _all: true },
        // seri diurutkan pengguna terbaru dulu supaya urutan deterministik (bukan acak antar permintaan)
        orderBy: [{ _count: { picUserId: 'desc' } }, { picUserId: 'desc' }],
        take: 20,
      }),
      db.product.findMany({
        where: notReady,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          name: true,
          sampleStatus: true,
          client: { select: { legalName: true } },
        },
      }),
      this.planning.alerts(undefined, ability),
    ]);
    const ids = workload.map((w) => w.picUserId!);
    const users = ids.length
      ? await db.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })
      : [];
    const name = new Map(users.map((u) => [u.id, u.name]));
    return {
      generatedAt: this.clock.now().toISOString(),
      counts: {
        productsReady,
        productsNotReady,
        projectsAwaitingFeasibility,
        openTasks,
        overdueTasks,
        approvalsWaiting,
      },
      workload: workload.map((w) => ({
        userId: String(w.picUserId),
        name: name.get(w.picUserId!) ?? `Pengguna #${w.picUserId}`,
        openTasks: w._count._all,
      })),
      notReadyProducts: notReadyList.map((p) => ({
        id: String(p.id),
        title: p.name,
        detail: `${p.client.legalName} · sampel ${p.sampleStatus}`,
        date: null,
        ref: { type: 'products', id: String(p.id) },
      })),
      stockAlerts: {
        critical: stock.alerts.filter((a) => a.severity === 'kritis').length,
        warning: stock.alerts.filter((a) => a.severity === 'peringatan').length,
        // kritis dulu; urutan dalam tingkat yang sama mengikuti hasil PlanningService
        items: [...stock.alerts]
          .sort(
            (x, y) =>
              Number(y.severity === 'kritis') - Number(x.severity === 'kritis'),
          )
          .slice(0, LIST_LIMIT)
          .map((a) => ({
            id: `${a.ref.type}:${a.ref.id}:${a.type}`,
            title: a.message,
            detail: null,
            date: null,
            ref: {
              type: STOCK_REF[a.ref.type] ?? a.ref.type,
              id: a.ref.id,
            },
            severity: a.severity,
          })),
      },
      waitingModules: WAITING.ops,
    };
  }
}
