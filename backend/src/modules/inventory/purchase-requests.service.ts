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
import {
  ApprovalsService,
  OPEN_APPROVAL_STATUSES,
} from '../approvals/approvals.service';
import { err, notify } from '../finance/finance.util';
import {
  CreatePurchaseRequestDto,
  ListPurchaseRequestsDto,
  UpdatePurchaseRequestDto,
} from './planning.dto';
import {
  PurchaseRequestApprovalStatus,
  PurchaseRequestCtx,
  PurchaseRequestStatus,
} from './purchase-request.state';
import { StockService } from './stock.service';

const include = {
  purchaseRequestItemsByPurchaseRequest: {
    where: { deletedAt: null },
    orderBy: { id: 'asc' },
  },
  approvalRequest: { select: { id: true, status: true, currentStep: true } },
  poItem: {
    select: { id: true, poId: true, po: { select: { poNo: true } } },
  },
} satisfies Prisma.PurchaseRequestInclude;
type Row = Prisma.PurchaseRequestGetPayload<{ include: typeof include }>;

/**
 * Purchase Request (FR-IN-05): usulan pembelian bahan/kemasan, biasanya dari kekurangan di material-check.
 * Status hanya lewat transisi; persetujuan lewat Approval Workflow `purchase_request` (BR-16).
 */
@Injectable()
export class PurchaseRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
    private readonly stock: StockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'PurchaseRequest',
    ) as Prisma.PurchaseRequestWhereInput;
  }

  private async present(row: Row) {
    const {
      purchaseRequestItemsByPurchaseRequest: items,
      approvalRequest,
      poItem,
      ...rest
    } = row;
    const names = await this.stock.itemsFor(items);
    return {
      ...rest,
      poNo: poItem?.po.poNo ?? null,
      approval: approvalRequest,
      items: items.map((i) => {
        const it = names.get(`${i.itemType}:${i.itemId}`);
        return {
          id: i.id,
          itemType: i.itemType,
          itemId: i.itemId,
          qty: i.qty.toString(),
          item: it
            ? { id: it.id, code: it.code, name: it.name, uom: it.uom }
            : { id: i.itemId, code: '?', name: '(item dihapus)', uom: '' },
        };
      }),
    };
  }

  async list(q: ListPurchaseRequestsDto, ability: AppAbility) {
    const filters: Prisma.PurchaseRequestWhereInput[] = [
      this.where(ability, 'read'),
      { deletedAt: null },
    ];
    if (q.status) filters.push({ status: q.status });
    if (q.poItemId) filters.push({ poItemId: BigInt(q.poItemId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.purchaseRequest.findMany({
        where,
        include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.purchaseRequest.count({ where }),
    ]);
    return paginated(
      await Promise.all(rows.map((r) => this.present(r))),
      total,
      q,
    );
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.purchaseRequest.findFirst({
      where: {
        AND: [{ id }, { deletedAt: null }, this.where(ability, 'read')],
      },
      include,
    });
    if (!row) return notFound('Purchase Request');
    return this.present(row);
  }

  /** Nomor berikutnya per tahun dengan advisory lock, supaya dua PR bersamaan tidak mendapat nomor sama. */
  private async nextNo(tx: DbTx) {
    const year = this.clock.today().getUTCFullYear();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'pr_no_' + year}))`;
    const prefix = `PR-${year}-`;
    const rows = await tx.$queryRaw<{ pr_no: string }[]>`
      SELECT pr_no FROM purchase_requests WHERE pr_no LIKE ${prefix + '%'}`;
    let max = 0;
    for (const { pr_no } of rows) {
      const n = Number(pr_no.slice(prefix.length));
      if (Number.isInteger(n)) max = Math.max(max, n);
    }
    return `${prefix}${String(max + 1).padStart(5, '0')}`;
  }

  private async validate(
    tx: DbTx,
    ability: AppAbility,
    poItemId: string | null | undefined,
    items: { itemType: string; itemId: string }[] | undefined,
  ) {
    if (poItemId) {
      const poi = await tx.purchaseOrderItem.findFirst({
        where: {
          id: BigInt(poItemId),
          deletedAt: null,
          po: {
            AND: [
              { deletedAt: null },
              accessibleWhere(
                ability,
                'read',
                'PurchaseOrder',
              ) as Prisma.PurchaseOrderWhereInput,
            ],
          },
        },
        select: { id: true },
      });
      if (!poi) return notFound('Item PO');
    }
    const seen = new Set<string>();
    for (const i of items ?? []) {
      const key = `${i.itemType}:${i.itemId}`;
      const ref = { type: i.itemType, id: i.itemId };
      if (seen.has(key))
        throw err(
          'PR_DUPLICATE_ITEM',
          'Satu bahan/kemasan hanya boleh muncul sekali dalam satu Purchase Request.',
          ref,
        );
      seen.add(key);
      if (!(await this.stock.itemInfo(tx, i.itemType, BigInt(i.itemId))))
        throw err(
          'PR_ITEM_NOT_FOUND',
          'Bahan baku atau kemasan tidak ditemukan.',
          ref,
        );
    }
  }

  async create(
    dto: CreatePurchaseRequestDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const id = await this.prisma.client.$transaction(async (tx) => {
      await this.validate(tx, ability, dto.poItemId, dto.items);
      const row = await tx.purchaseRequest.create({
        data: {
          prNo: await this.nextNo(tx),
          requestedBy: user.id,
          poItemId: dto.poItemId ? BigInt(dto.poItemId) : null,
          status: 'draft',
          createdBy: user.id,
          purchaseRequestItemsByPurchaseRequest: {
            create: dto.items.map((i) => ({
              itemType: i.itemType,
              itemId: BigInt(i.itemId),
              qty: new Prisma.Decimal(i.qty),
              createdBy: user.id,
            })),
          },
        },
      });
      await this.activity.record(
        {
          entityType: 'purchase_requests',
          entityId: row.id,
          action: 'purchase_request.created',
          after: { prNo: row.prNo, items: dto.items, by: user.id },
        },
        tx,
      );
      return row.id;
    });
    return this.get(id, ability);
  }

  /** Hanya saat draft: setelah diajukan, isi yang disetujui tidak boleh berubah diam-diam. */
  async update(
    id: bigint,
    dto: UpdatePurchaseRequestDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${id} FOR UPDATE`;
      const before = await tx.purchaseRequest.findFirst({
        where: {
          AND: [{ id }, { deletedAt: null }, this.where(ability, 'update')],
        },
      });
      if (!before) return notFound('Purchase Request');
      if (before.status !== 'draft')
        throw err(
          'PR_NOT_EDITABLE',
          'Purchase Request hanya dapat diubah saat berstatus draft.',
          { type: 'purchase_requests', id: String(id) },
        );
      await this.validate(tx, ability, dto.poItemId, dto.items);
      if (dto.items) {
        await tx.purchaseRequestItem.updateMany({
          where: { purchaseRequestId: id, deletedAt: null },
          data: { deletedAt: this.clock.now() },
        });
        await tx.purchaseRequestItem.createMany({
          data: dto.items.map((i) => ({
            purchaseRequestId: id,
            itemType: i.itemType,
            itemId: BigInt(i.itemId),
            qty: new Prisma.Decimal(i.qty),
            createdBy: user.id,
          })),
        });
      }
      if (dto.poItemId !== undefined)
        await tx.purchaseRequest.update({
          where: { id },
          data: {
            poItemId: dto.poItemId ? BigInt(dto.poItemId) : null,
            updatedBy: user.id,
          },
        });
      await this.activity.record(
        {
          entityType: 'purchase_requests',
          entityId: id,
          action: 'purchase_request.updated',
          after: { ...dto, by: user.id },
        },
        tx,
      );
    });
    return this.get(id, ability);
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const found = await tx.purchaseRequest.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!found) return notFound('Purchase Request');
    await tx.$queryRaw`SELECT id FROM purchase_requests WHERE id = ${id} FOR UPDATE`;
    const pr = await tx.purchaseRequest.findFirstOrThrow({
      where: { id },
      include: { approvalRequest: { select: { status: true } } },
    });
    const itemCount = await tx.purchaseRequestItem.count({
      where: { purchaseRequestId: id, deletedAt: null },
    });
    const ctx: PurchaseRequestCtx = {
      prId: id,
      itemCount,
      approvalStatus: (pr.approvalRequest?.status ??
        null) as PurchaseRequestApprovalStatus,
    };
    return {
      status: pr.status as PurchaseRequestStatus,
      ctx,
      record: pr as unknown as Record<string, unknown>,
    };
  }

  async persistTransition(
    id: bigint,
    to: PurchaseRequestStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const { action, note, user } = input;
    const key = { entityType: 'purchase_requests', entityId: id };
    const ref = { type: 'purchase_requests', id: String(id) };
    const data: Prisma.PurchaseRequestUncheckedUpdateInput = {
      status: to,
      updatedBy: user.id,
    };
    switch (action) {
      case 'submit': {
        const req = await this.approvals.submit(tx, {
          transactionType: 'purchase_request',
          ...key,
          proposerId: user.id,
        });
        data.approvalRequestId = req.id;
        await notify(
          tx,
          this.clock,
          { role: 'DIR' },
          { type: 'purchase_requests', id },
          'Purchase Request menunggu persetujuan.',
        );
        break;
      }
      case 'approve': {
        const { outcome } = await this.approvals.decide(tx, {
          ...key,
          decision: 'setuju',
          notes: note?.trim(),
          user,
        });
        if (outcome !== 'approved')
          throw err(
            'APPROVAL_STEP_PENDING',
            'Persetujuan Purchase Request belum final.',
            ref,
          );
        await notify(
          tx,
          this.clock,
          { role: 'OPS' },
          { type: 'purchase_requests', id },
          'Purchase Request disetujui; lakukan pemesanan ke pemasok.',
        );
        break;
      }
      case 'reject': {
        const n = note?.trim();
        if (!n)
          throw err(
            'NOTE_REQUIRED',
            'Catatan wajib diisi untuk penolakan.',
            ref,
          );
        await this.approvals.decide(tx, {
          ...key,
          decision: 'tolak',
          notes: n,
          user,
        });
        break;
      }
      case 'cancel': {
        if (!note?.trim())
          throw err('NOTE_REQUIRED', 'Alasan pembatalan wajib diisi.', ref);
        // permintaan persetujuan yang masih terbuka ikut dibatalkan
        await tx.approvalRequest.updateMany({
          where: {
            entityType: 'purchase_requests',
            entityId: id,
            status: { in: OPEN_APPROVAL_STATUSES },
            deletedAt: null,
          },
          data: { status: 'batal' },
        });
        break;
      }
      case 'receive':
        if (!note?.trim())
          throw err(
            'NOTE_REQUIRED',
            'Catatan penerimaan wajib diisi (mis. nomor surat jalan); stok dicatat lewat penerimaan lot.',
            ref,
          );
        break;
      default:
        break;
    }
    return tx.purchaseRequest.update({ where: { id }, data });
  }
}
