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
  ],
  legal: [] as string[],
  ops: ['Persediaan produk jadi'],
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
    // Peran tanpa izin baca atas modul itu: kartunya nol (filter yang tidak cocok dengan baris mana pun), bukan error
    if (!ability.can('read', subject)) return { id: { in: [] } } as T;
    return accessibleWhere(ability, 'read', subject) as T;
  }

  private base(ability: AppAbility) {
    return {
      client: this.w<Prisma.ClientWhereInput>(ability, 'Client'),
      product: this.w<Prisma.ProductWhereInput>(ability, 'Product'),
      project: this.w<Prisma.ProjectWhereInput>(ability, 'Project'),
      agreement: this.w<Prisma.AgreementWhereInput>(ability, 'Agreement'),
      task: this.w<Prisma.TaskWhereInput>(ability, 'Task'),
      batch: this.w<Prisma.ProductionBatchWhereInput>(
        ability,
        'ProductionBatch',
      ),
      delivery: this.w<Prisma.DeliveryWhereInput>(ability, 'Delivery'),
      complaint: this.w<Prisma.ComplaintWhereInput>(ability, 'Complaint'),
      notice: this.w<Prisma.LegalNoticeWhereInput>(ability, 'LegalNotice'),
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

  /** Komplain terbuka dan penyerahan terjadwal untuk CS (BRD §26). */
  private async csExtras(b: ReturnType<RoleDashboardsService['base']>) {
    const db = this.prisma.client;
    const complaints: Prisma.ComplaintWhereInput = {
      AND: [
        b.complaint,
        { status: { in: ['baru', 'investigasi', 'menunggu_klien'] } },
      ],
    };
    const deliveries: Prisma.DeliveryWhereInput = {
      AND: [b.delivery, { status: { in: ['disiapkan', 'dikirim'] } }],
    };
    const [openComplaints, scheduledDeliveries, complaintList, deliveryList] =
      await Promise.all([
        db.complaint.count({ where: complaints }),
        db.delivery.count({ where: deliveries }),
        db.complaint.findMany({
          where: complaints,
          orderBy: [{ reportedDate: 'asc' }, { id: 'asc' }],
          take: LIST_LIMIT,
          select: {
            id: true,
            ticketNo: true,
            type: true,
            reportedDate: true,
            client: { select: { legalName: true } },
          },
        }),
        db.delivery.findMany({
          where: deliveries,
          orderBy: [
            { plannedDate: { sort: 'asc', nulls: 'last' } },
            { id: 'asc' },
          ],
          take: LIST_LIMIT,
          select: {
            id: true,
            method: true,
            status: true,
            plannedDate: true,
            po: {
              select: { poNo: true, client: { select: { legalName: true } } },
            },
          },
        }),
      ]);
    return {
      counts: { openComplaints, scheduledDeliveries },
      complaints: complaintList.map((c) => ({
        id: String(c.id),
        title: c.ticketNo,
        detail: c.type,
        clientName: c.client.legalName,
        date: day(c.reportedDate),
        ref: { type: 'complaints', id: String(c.id) },
      })),
      deliveries: deliveryList.map((d) => ({
        id: String(d.id),
        title: d.po.poNo,
        detail: `${d.method} · ${d.status}`,
        clientName: d.po.client.legalName,
        date: day(d.plannedDate),
        ref: { type: 'deliveries', id: String(d.id) },
      })),
    };
  }

  /** Produksi, QC, dan kesiapan serah untuk Manager Operasional (BRD §28). */
  private async opsExtras(
    b: ReturnType<RoleDashboardsService['base']>,
    today: Date,
  ) {
    const db = this.prisma.client;
    const running: Prisma.ProductionBatchWhereInput = {
      AND: [b.batch, { status: { in: ['produksi', 'tertunda'] } }],
    };
    const todayBatches: Prisma.ProductionBatchWhereInput = {
      AND: [
        b.batch,
        {
          productionDate: today,
          status: { in: ['menunggu', 'produksi', 'tertunda'] },
        },
      ],
    };
    const readyToHandOver: Prisma.ProductionBatchWhereInput = {
      AND: [b.batch, { status: 'lulus', deliveryItemsByBatch: { none: {} } }],
    };
    const batchItem = (x: {
      id: bigint;
      batchNo: string;
      status: string;
      productionDate: Date | null;
      product: { name: string };
    }) => ({
      id: String(x.id),
      title: x.batchNo,
      detail: x.product.name,
      date: day(x.productionDate),
      ref: { type: 'production_batches', id: String(x.id) },
    });
    const sel = {
      id: true,
      batchNo: true,
      status: true,
      productionDate: true,
      product: { select: { name: true } },
    } as const;
    const [
      productionsRunning,
      productionsToday,
      batchesAwaitingQc,
      batchesFailedQc,
      batchesReadyToHandOver,
      overdueRecords,
      runningList,
      qcList,
      failedList,
      readyList,
    ] = await Promise.all([
      db.productionBatch.count({ where: running }),
      db.productionBatch.count({ where: todayBatches }),
      db.productionBatch.count({
        where: { AND: [b.batch, { status: 'menunggu_qc' }] },
      }),
      db.productionBatch.count({
        where: { AND: [b.batch, { status: 'gagal' }] },
      }),
      db.productionBatch.count({ where: readyToHandOver }),
      // produksi terlambat = deadline produksi (DL-02/03) yang terlewat, dihitung Deadline Engine
      db.deadline.count({
        where: {
          entityType: 'production_records',
          status: 'terlewat',
          rule: { code: { in: ['DL-02', 'DL-03'] } },
        },
      }),
      db.productionBatch.findMany({
        where: running,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: sel,
      }),
      db.productionBatch.findMany({
        where: { AND: [b.batch, { status: 'menunggu_qc' }] },
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: sel,
      }),
      db.productionBatch.findMany({
        where: { AND: [b.batch, { status: 'gagal' }] },
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: sel,
      }),
      db.productionBatch.findMany({
        where: readyToHandOver,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: sel,
      }),
    ]);
    return {
      counts: {
        productionsRunning,
        productionsToday,
        productionsOverdue: overdueRecords,
        batchesAwaitingQc,
        batchesFailedQc,
        batchesReadyToHandOver,
      },
      runningBatches: runningList.map(batchItem),
      qcPendingBatches: qcList.map(batchItem),
      qcFailedBatches: failedList.map(batchItem),
      readyToHandOver: readyList.map(batchItem),
    };
  }

  /** Surat hukum untuk Legal (BRD §27): perlu dikirim, teguran berjalan, pengakhiran, risiko wanprestasi, Deposit pascapengakhiran. */
  private async legalExtras(
    b: ReturnType<RoleDashboardsService['base']>,
    today: Date,
  ) {
    const db = this.prisma.client;
    const fmDays =
      (
        await db.deadlineRule.findFirst({
          where: { code: 'DL-09' },
          select: { amount: true },
        })
      )?.amount ?? 60;
    const fmLimit = new Date(today.getTime() - fmDays * 86_400_000);
    const inc = {
      agreement: { select: { agreementNo: true } },
    } as const;
    const toSend: Prisma.LegalNoticeWhereInput = {
      AND: [b.notice, { status: 'disetujui' }],
    };
    const warnings: Prisma.LegalNoticeWhereInput = {
      AND: [b.notice, { noticeType: 'teguran', status: 'berjalan' }],
    };
    const terminations: Prisma.LegalNoticeWhereInput = {
      AND: [
        b.notice,
        {
          noticeType: 'pengakhiran',
          status: { in: ['berjalan', 'inventarisasi'] },
        },
      ],
    };
    // Risiko wanprestasi: teguran yang melewati batas perbaikan DL-10, atau Force Majeure melewati batas DL-09
    const overdueWarningIds = (
      await db.deadline.findMany({
        where: {
          entityType: 'legal_notices',
          status: 'terlewat',
          rule: { code: 'DL-10' },
        },
        select: { entityId: true },
      })
    ).map((d) => d.entityId);
    const risk: Prisma.LegalNoticeWhereInput = {
      AND: [
        b.notice,
        {
          OR: [
            { id: { in: overdueWarningIds }, status: 'berjalan' },
            {
              noticeType: 'force_majeure',
              status: 'berjalan',
              eventDate: { lt: fmLimit },
            },
          ],
        },
      ],
    };
    const terminatingAgreements = (
      await db.legalNotice.findMany({
        where: {
          noticeType: 'pengakhiran',
          deletedAt: null,
          status: { in: ['berjalan', 'inventarisasi', 'selesai'] },
        },
        select: { agreementId: true },
      })
    ).map((n) => n.agreementId);
    const deposits: Prisma.DepositWhereInput = {
      deletedAt: null,
      status: {
        in: ['diterima', 'ditahan', 'dalam_pemeriksaan', 'siap_kembali'],
      },
      masterPo: { agreementId: { in: terminatingAgreements } },
    };
    const [
      toSendCount,
      warningsCount,
      terminationsCount,
      riskCount,
      depositCount,
      toSendList,
      warningList,
      terminationList,
      riskList,
      depositList,
    ] = await Promise.all([
      db.legalNotice.count({ where: toSend }),
      db.legalNotice.count({ where: warnings }),
      db.legalNotice.count({ where: terminations }),
      db.legalNotice.count({ where: risk }),
      db.deposit.count({ where: deposits }),
      db.legalNotice.findMany({
        where: toSend,
        include: inc,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
      }),
      db.legalNotice.findMany({
        where: warnings,
        include: inc,
        orderBy: { eventDate: 'asc' },
        take: LIST_LIMIT,
      }),
      db.legalNotice.findMany({
        where: terminations,
        include: inc,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
      }),
      db.legalNotice.findMany({
        where: risk,
        include: inc,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
      }),
      db.deposit.findMany({
        where: deposits,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          status: true,
          masterPo: { select: { poNo: true } },
        },
      }),
    ]);
    const item = (
      n: (typeof toSendList)[number],
      detail: string,
      date: Date | null,
    ) => ({
      id: String(n.id),
      title: n.agreement.agreementNo,
      detail,
      date: day(date),
      ref: { type: 'legal_notices', id: String(n.id) },
    });
    return {
      counts: {
        noticesToSend: toSendCount,
        warningsInProgress: warningsCount,
        terminationsInProgress: terminationsCount,
        defaultRisks: riskCount,
        terminationDeposits: depositCount,
      },
      noticesToSend: toSendList.map((n) =>
        item(n, `${n.noticeType} disetujui, catat tanggal kirim/terima`, null),
      ),
      warnings: warningList.map((n) =>
        item(n, 'Teguran berjalan', n.eventDate),
      ),
      terminations: terminationList.map((n) =>
        item(
          n,
          n.status === 'inventarisasi'
            ? 'Inventarisasi tercatat'
            : 'Menunggu inventarisasi',
          n.effectiveDate,
        ),
      ),
      defaultRisks: riskList.map((n) =>
        item(
          n,
          n.noticeType === 'teguran'
            ? 'Batas perbaikan teguran terlewat'
            : 'Force Majeure melewati batas hak pengakhiran',
          n.eventDate,
        ),
      ),
      terminationDeposits: depositList.map((d) => ({
        id: String(d.id),
        title: d.masterPo.poNo,
        detail: `Deposit ${d.status}`,
        date: null,
        ref: { type: 'deposits', id: String(d.id) },
      })),
    };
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
    const extra = await this.csExtras(b);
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
        ...extra.counts,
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
      complaints: extra.complaints,
      deliveries: extra.deliveries,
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
    const extra = await this.legalExtras(b, today);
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
        ...extra.counts,
      },
      posToVerify: posToVerifyList.map((po) => ({
        id: String(po.id),
        title: po.poNo,
        clientName: po.client.legalName,
        detail: 'Menunggu verifikasi Legal',
        ref: { type: 'purchase_orders', id: String(po.id) },
      })),
      noticesToSend: extra.noticesToSend,
      warnings: extra.warnings,
      terminations: extra.terminations,
      defaultRisks: extra.defaultRisks,
      terminationDeposits: extra.terminationDeposits,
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
    const extra = await this.opsExtras(b, this.clock.today());
    return {
      generatedAt: this.clock.now().toISOString(),
      counts: {
        productsReady,
        productsNotReady,
        projectsAwaitingFeasibility,
        openTasks,
        overdueTasks,
        approvalsWaiting,
        ...extra.counts,
      },
      runningBatches: extra.runningBatches,
      qcPendingBatches: extra.qcPendingBatches,
      qcFailedBatches: extra.qcFailedBatches,
      readyToHandOver: extra.readyToHandOver,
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

  /** Dashboard PIC Teknis: tugas yang dikerjakan sendiri (scope `assigned`, jadi hanya tugas miliknya). */
  async pic(user: AuthUser, ability: AppAbility) {
    this.assert(user, ability, 'PIC_TEKNIS');
    const db = this.prisma.client;
    const b = this.base(ability);
    const open = this.openTask();
    const item = (t: {
      id: bigint;
      title: string;
      entityType: string;
      deadline: { dueDate: Date } | null;
    }) => ({
      id: String(t.id),
      title: t.title,
      detail: t.entityType,
      date: day(t.deadline?.dueDate ?? null),
      ref: { type: 'tasks', id: String(t.id) },
    });
    const select = {
      id: true,
      title: true,
      entityType: true,
      deadline: { select: { dueDate: true } },
    } as const;
    const [openTasks, overdueTasks, approvalsWaiting, overdueList, openList] =
      await Promise.all([
        db.task.count({ where: { AND: [b.task, open] } }),
        db.task.count({ where: { AND: [b.task, open, { isOverdue: true }] } }),
        this.approvalsWaitingMe(user, ability),
        db.task.findMany({
          where: { AND: [b.task, open, { isOverdue: true }] },
          orderBy: { id: 'asc' },
          take: LIST_LIMIT,
          select,
        }),
        db.task.findMany({
          where: { AND: [b.task, open, { isOverdue: false }] },
          orderBy: [{ deadline: { dueDate: 'asc' } }, { id: 'asc' }],
          take: LIST_LIMIT,
          select,
        }),
      ]);
    return {
      generatedAt: this.clock.now().toISOString(),
      counts: { openTasks, overdueTasks, approvalsWaiting },
      overdueTasks: overdueList.map(item),
      upcomingTasks: openList.map(item),
      waitingModules: [] as string[],
    };
  }

  /** Dashboard Finance: permintaan invoice, tagihan, dan pembayaran yang menunggu tindakan. */
  async finance(user: AuthUser, ability: AppAbility) {
    this.assert(user, ability, 'FINANCE');
    const db = this.prisma.client;
    const b = this.base(ability);
    const requests = this.w<Prisma.InvoiceRequestWhereInput>(
      ability,
      'InvoiceRequest',
    );
    const invoices = this.w<Prisma.InvoiceWhereInput>(ability, 'Invoice');
    const payments = this.w<Prisma.PaymentWhereInput>(ability, 'Payment');
    const open = this.openTask();
    const reqWhere: Prisma.InvoiceRequestWhereInput = {
      AND: [requests, { status: { in: ['diajukan', 'diperiksa'] } }],
    };
    const outstanding: Prisma.InvoiceWhereInput = {
      AND: [
        invoices,
        { status: { in: ['terbit', 'menunggu', 'sebagian', 'terlambat'] } },
      ],
    };
    const overdue: Prisma.InvoiceWhereInput = {
      AND: [invoices, { status: 'terlambat' }],
    };
    const toVerify: Prisma.PaymentWhereInput = {
      AND: [payments, { status: 'menunggu_verifikasi' }],
    };
    const [
      requestsWaiting,
      invoicesOutstanding,
      invoicesOverdue,
      paymentsToVerify,
      openTasks,
      approvalsWaiting,
      requestList,
      overdueList,
      paymentList,
    ] = await Promise.all([
      db.invoiceRequest.count({ where: reqWhere }),
      db.invoice.count({ where: outstanding }),
      db.invoice.count({ where: overdue }),
      db.payment.count({ where: toVerify }),
      db.task.count({ where: { AND: [b.task, open] } }),
      this.approvalsWaitingMe(user, ability),
      db.invoiceRequest.findMany({
        where: reqWhere,
        orderBy: { id: 'asc' },
        take: LIST_LIMIT,
        select: {
          id: true,
          invoiceType: true,
          status: true,
          po: {
            select: { poNo: true, client: { select: { legalName: true } } },
          },
        },
      }),
      db.invoice.findMany({
        where: overdue,
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
        take: LIST_LIMIT,
        select: {
          id: true,
          invoiceNo: true,
          dueDate: true,
          outstanding: true,
          client: { select: { legalName: true } },
        },
      }),
      db.payment.findMany({
        where: toVerify,
        orderBy: [{ paymentDate: 'asc' }, { id: 'asc' }],
        take: LIST_LIMIT,
        select: {
          id: true,
          amount: true,
          paymentDate: true,
          invoice: {
            select: {
              invoiceNo: true,
              client: { select: { legalName: true } },
            },
          },
        },
      }),
    ]);
    return {
      generatedAt: this.clock.now().toISOString(),
      counts: {
        requestsWaiting,
        invoicesOutstanding,
        invoicesOverdue,
        paymentsToVerify,
        openTasks,
        approvalsWaiting,
      },
      requests: requestList.map((r) => ({
        id: String(r.id),
        title: r.po.poNo,
        detail: `${r.invoiceType} · ${r.status}`,
        clientName: r.po.client.legalName,
        date: null,
        ref: { type: 'invoice_requests', id: String(r.id) },
      })),
      overdueInvoices: overdueList.map((i) => ({
        id: String(i.id),
        title: i.invoiceNo,
        detail: 'Sisa tagihan',
        amount: i.outstanding.toFixed(2),
        clientName: i.client.legalName,
        date: day(i.dueDate),
        ref: { type: 'invoices', id: String(i.id) },
      })),
      paymentsToVerify: paymentList.map((p) => ({
        id: String(p.id),
        title: p.invoice.invoiceNo,
        detail: 'Pembayaran',
        amount: p.amount.toFixed(2),
        clientName: p.invoice.client.legalName,
        date: day(p.paymentDate),
        ref: { type: 'payments', id: String(p.id) },
      })),
      waitingModules: [] as string[],
    };
  }
}
