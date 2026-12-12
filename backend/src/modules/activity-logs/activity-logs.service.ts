import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth/auth.types';
import { AbilityFactory } from '../../common/authz/ability.factory';
import {
  accessibleWhere,
  canUnrestricted,
} from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { DocumentsService } from '../documents/documents.service';
import { EntityHistoryDto, ListActivityLogsDto } from './activity-logs.dto';

const LOG_SELECT = {
  id: true,
  occurredAt: true,
  userId: true,
  entityType: true,
  entityId: true,
  action: true,
  beforeData: true,
  afterData: true,
  requestId: true,
  note: true,
  correctsLogId: true,
} satisfies Prisma.ActivityLogSelect;

/**
 * Entitas yang riwayatnya dapat dibuka per record, beserta subject CASL dan cara memeriksa bahwa record itu boleh dibaca
 * pengguna. Tipe di luar daftar ini ditolak (fail closed) sampai modulnya didaftarkan di sini.
 */
const HISTORY_ENTITIES = {
  clients: 'Client',
  products: 'Product',
  projects: 'Project',
  tasks: 'Task',
  agreements: 'Agreement',
  bpom_notifications: 'BpomNotification',
  deadlines: 'Deadline',
  purchase_orders: 'PurchaseOrder',
  invoice_requests: 'InvoiceRequest',
  invoices: 'Invoice',
  payments: 'Payment',
  deposits: 'Deposit',
  reconciliations: 'Reconciliation',
  production_records: 'ProductionRecord',
  production_batches: 'ProductionBatch',
  qc_records: 'QcRecord',
  inventory_batches: 'InventoryBatch',
  purchase_requests: 'PurchaseRequest',
  stock_opname: 'StockOpname',
  documents: 'Document',
} as const;
type HistoryType = keyof typeof HISTORY_ENTITIES;

@Injectable()
export class ActivityLogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilities: AbilityFactory,
    private readonly documents: DocumentsService,
  ) {}

  /** Log global: hanya peran dengan izin `read ActivityLog` (Direktur, BRD §4A) yang sampai ke sini (dijaga @CheckAbility). */
  async list(q: ListActivityLogsDto) {
    const where: Prisma.ActivityLogWhereInput = {
      ...(q.entityType && { entityType: q.entityType }),
      ...(q.entityId && { entityId: BigInt(q.entityId) }),
      ...(q.userId && { userId: BigInt(q.userId) }),
      ...(q.action && { action: q.action }),
      ...((q.from || q.to) && {
        occurredAt: {
          ...(q.from && { gte: new Date(q.from) }),
          ...(q.to && { lte: new Date(q.to) }),
        },
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.activityLog.findMany({
        where,
        select: LOG_SELECT,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.activityLog.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  /** Tab Riwayat: siapa pun yang boleh MEMBACA record boleh melihat riwayat record itu, dan hanya itu. */
  async forEntity(
    entityType: string,
    id: bigint,
    q: EntityHistoryDto,
    user: AuthUser,
  ) {
    if (!(entityType in HISTORY_ENTITIES)) return notFound('Riwayat entitas');
    const type = entityType as HistoryType;
    const ability = await this.abilities.build(user);
    // Tanpa izin baca atas jenis entitas ini, riwayatnya pun tidak terlihat (sama seperti entitas yang tak ditemukan).
    if (!ability.can('read', HISTORY_ENTITIES[type])) return notFound('Data');
    // Deadline: yang boleh membacanya = yang boleh melihat deadline itu (Direktur/Ops semua; lainnya hanya tugas atau
    // rule yang menjadi tanggung jawab perannya), sama seperti `GET /deadlines/:id`.
    const where =
      type === 'deadlines'
        ? {
            AND: [
              { id },
              accessibleWhere(ability, 'read', 'Deadline') && {},
              canUnrestricted(ability, 'read', 'Deadline')
                ? {}
                : {
                    OR: [
                      { tasksByDeadline: { some: { picUserId: user.id } } },
                      { rule: { responsibleRoleId: { in: user.roleIds } } },
                    ],
                  },
            ],
          }
        : {
            AND: [
              { id },
              accessibleWhere(ability, 'read', HISTORY_ENTITIES[type]),
            ],
          };
    const exists = await {
      clients: () => this.prisma.client.client.count({ where }),
      products: () => this.prisma.client.product.count({ where }),
      projects: () => this.prisma.client.project.count({ where }),
      tasks: () => this.prisma.client.task.count({ where }),
      agreements: () => this.prisma.client.agreement.count({ where }),
      bpom_notifications: () =>
        this.prisma.client.bpomNotification.count({ where }),
      deadlines: () => this.prisma.client.deadline.count({ where }),
      purchase_orders: () => this.prisma.client.purchaseOrder.count({ where }),
      invoice_requests: () =>
        this.prisma.client.invoiceRequest.count({ where }),
      invoices: () => this.prisma.client.invoice.count({ where }),
      payments: () => this.prisma.client.payment.count({ where }),
      deposits: () => this.prisma.client.deposit.count({ where }),
      reconciliations: () => this.prisma.client.reconciliation.count({ where }),
      production_records: () =>
        this.prisma.client.productionRecord.count({ where }),
      production_batches: () =>
        this.prisma.client.productionBatch.count({ where }),
      qc_records: () => this.prisma.client.qcRecord.count({ where }),
      inventory_batches: () =>
        this.prisma.client.inventoryBatch.count({ where }),
      purchase_requests: () =>
        this.prisma.client.purchaseRequest.count({ where }),
      stock_opname: () => this.prisma.client.stockOpname.count({ where }),
      documents: async () =>
        (await this.documents.isVisible(id, user, ability)) ? 1 : 0,
    }[type]();
    if (!exists) return notFound('Data');
    const logWhere = { entityType, entityId: id };
    const [rows, total] = await Promise.all([
      this.prisma.client.activityLog.findMany({
        where: logWhere,
        select: LOG_SELECT,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.activityLog.count({ where: logWhere }),
    ]);
    return paginated(rows, total, q);
  }
}
