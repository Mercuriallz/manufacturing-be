import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  CreateProductDto,
  ListPackagingOptionsDto,
  ListProductsDto,
  SampleResponseDto,
  UpdateProductDto,
} from './products.dto';
import type { ProductCtx, SampleStatus } from './products.state';
import type { AuthUser } from '../../common/auth/auth.types';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { ClockService } from '../../common/time/clock.service';
import { DocumentsService } from '../documents/documents.service';
import { err } from '../finance/finance.util';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly documents: DocumentsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Product',
    ) as Prisma.ProductWhereInput;
  }

  async create(dto: CreateProductDto, ability: AppAbility) {
    const clientId = BigInt(dto.clientId);
    return this.prisma.client.$transaction(async (tx) => {
      // klien harus ada dan terlihat oleh pembuat (tidak membuat produk di klien yang tak boleh diakses)
      const client = await tx.client.findFirst({
        where: {
          AND: [
            { id: clientId },
            accessibleWhere(
              ability,
              'read',
              'Client',
            ) as Prisma.ClientWhereInput,
          ],
        },
      });
      if (!client) return notFound('Klien');
      const { clientId: _omit, packagingItemId, ...rest } = dto;
      void _omit;
      await this.assertPackaging(tx, clientId, packagingItemId);
      const tmp = await tx.product.create({
        data: {
          ...rest,
          clientId,
          packagingItemId: packagingItemId ? BigInt(packagingItemId) : null,
          productCode: `TMP-${randomUUID()}`,
        },
      });
      const product = await tx.product.update({
        where: { id: tmp.id },
        data: { productCode: `PRD-${String(tmp.id).padStart(5, '0')}` },
      });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: product.id,
          action: 'product.created',
          after: product,
        },
        tx,
      );
      return product;
    });
  }

  async list(q: ListProductsDto, ability: AppAbility) {
    const filters: Prisma.ProductWhereInput[] = [this.where(ability, 'read')];
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.sampleStatus) filters.push({ sampleStatus: q.sampleStatus });
    if (q.q)
      filters.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { productCode: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.product.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.product.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.product.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
    });
    return row ?? notFound('Produk');
  }

  /** Kemasan harus ada dan boleh dipakai klien ini: umum, atau khusus untuk klien yang sama. */
  private async assertPackaging(
    tx: DbTx,
    clientId: bigint,
    packagingItemId: string | null | undefined,
  ) {
    if (!packagingItemId) return;
    const item = await tx.packagingItem.findFirst({
      where: { id: BigInt(packagingItemId), deletedAt: null },
      select: { isClientSpecific: true, clientId: true },
    });
    const ref = { type: 'packaging_items', id: packagingItemId };
    if (!item)
      throw err('PACKAGING_NOT_FOUND', 'Kemasan tidak ditemukan.', ref);
    if (item.isClientSpecific && item.clientId !== clientId)
      throw err(
        'PACKAGING_OTHER_CLIENT',
        'Kemasan ini khusus klien lain dan tidak bisa dipilih untuk produk ini.',
        ref,
      );
  }

  /** Daftar kemasan yang bisa dipilih CS: umum + khusus klien yang diminta. Dibaca lewat izin Produk, bukan Persediaan. */
  async packagingOptions(q: ListPackagingOptionsDto) {
    const rows = await this.prisma.client.packagingItem.findMany({
      where: {
        deletedAt: null,
        OR: [
          { isClientSpecific: false },
          ...(q.clientId ? [{ clientId: BigInt(q.clientId) }] : []),
        ],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      packagingType: r.packagingType,
      size: r.size,
      isClientSpecific: r.isClientSpecific,
      hasImage: r.imageDocId !== null,
    }));
  }

  async packagingImageUrl(packagingItemId: bigint, clientId?: bigint) {
    const item = await this.prisma.client.packagingItem.findFirst({
      where: { id: packagingItemId, deletedAt: null },
    });
    if (!item || (item.isClientSpecific && item.clientId !== clientId))
      return notFound('Kemasan');
    const url = item.imageDocId
      ? await this.documents.inlineUrlOfLatest(item.imageDocId)
      : null;
    if (!url) return notFound('Gambar kemasan');
    return { url };
  }

  async update(id: bigint, dto: UpdateProductDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx: DbTx) => {
      const before = await tx.product.findFirst({
        where: {
          AND: [
            { id },
            this.where(ability, 'read'),
            this.where(ability, 'update'),
          ],
        },
      });
      if (!before) return notFound('Produk');
      const { packagingItemId, ...rest } = dto;
      await this.assertPackaging(tx, before.clientId, packagingItemId);
      const after = await tx.product.update({
        where: { id },
        data: {
          ...rest,
          ...(packagingItemId !== undefined && {
            packagingItemId: packagingItemId ? BigInt(packagingItemId) : null,
          }),
        },
      });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: id,
          action: 'product.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  /** Dokumen sah sebagai Berita Acara: aktif dan tertaut ke produk ini. */
  private async docLinkedToProduct(tx: DbTx, docId: bigint, productId: bigint) {
    const n = await tx.documentLink.count({
      where: {
        documentId: docId,
        entityType: 'products',
        entityId: productId,
        deletedAt: null,
        document: { deletedAt: null },
      },
    });
    return n > 0;
  }

  /** Muat produk + konteks guard (iterasi sampel terbaru) untuk state machine. */
  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.product.findFirst({ where: { id } });
    if (!row) return notFound('Produk');
    const latest = await tx.sampleIteration.findFirst({
      where: { productId: id, deletedAt: null },
      orderBy: { iterationNo: 'desc' },
    });
    const ctx: ProductCtx = {
      productId: id,
      latest: latest
        ? {
            iterationNo: latest.iterationNo,
            result: latest.result,
            approvalDocValid: latest.approvalDocId
              ? await this.docLinkedToProduct(tx, latest.approvalDocId, id)
              : false,
          }
        : undefined,
    };
    return {
      status: row.sampleStatus as SampleStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /** Efek samping transisi pada iterasi sampel (dalam transaksi transisi). */
  async onTransition(
    tx: DbTx,
    productId: bigint,
    action: string,
    user: AuthUser,
  ) {
    const latest = await tx.sampleIteration.findFirst({
      where: { productId, deletedAt: null },
      orderBy: { iterationNo: 'desc' },
    });
    if (action === 'send_to_client') {
      if (latest && latest.sentDate === null)
        await tx.sampleIteration.update({
          where: { id: latest.id },
          data: { sentDate: this.clock.today() },
        });
      else
        await tx.sampleIteration.create({
          data: {
            productId,
            iterationNo: (latest?.iterationNo ?? 0) + 1,
            sentDate: this.clock.today(),
          },
        });
    }
    if (action === 'request_revision' && latest) {
      // FR-PR-02: revisi membuka iterasi berikutnya + tugas baru untuk yang meminta
      await tx.sampleIteration.create({
        data: { productId, iterationNo: latest.iterationNo + 1 },
      });
      const task = await tx.task.create({
        data: {
          entityType: 'products',
          entityId: productId,
          activityCode: 'sample_revision',
          title: `Kerjakan revisi sampel (iterasi ${latest.iterationNo})`,
          picUserId: user.id,
          taskAssignmentsByTask: {
            create: {
              assigneeId: user.id,
              assignedBy: user.id,
              assignedAt: this.clock.now(),
            },
          },
        },
      });
      await this.activity.record(
        {
          entityType: 'tasks',
          entityId: task.id,
          action: 'task.created',
          after: task,
        },
        tx,
      );
    }
  }

  async listSamples(productId: bigint, ability: AppAbility) {
    await this.get(productId, ability);
    return this.prisma.client.sampleIteration.findMany({
      where: { productId, deletedAt: null },
      orderBy: { iterationNo: 'asc' },
    });
  }

  /** Catat tanggapan klien pada iterasi terbaru yang sedang menunggu. Status produk tetap hanya berubah lewat transisi. */
  async recordResponse(
    productId: bigint,
    dto: SampleResponseDto,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: {
          AND: [
            { id: productId },
            this.where(ability, 'read'),
            this.where(ability, 'update'),
          ],
        },
      });
      if (!product) return notFound('Produk');
      const fail = (code: string, message: string): never => {
        throw new BusinessRuleError(code, message, [{ code, message }]);
      };
      if (product.sampleStatus !== 'menunggu')
        fail(
          'SAMPLE_NOT_WITH_CLIENT',
          'Tanggapan klien hanya dapat dicatat saat sampel berstatus "menunggu" tanggapan.',
        );
      const it = await tx.sampleIteration.findFirst({
        where: { productId, deletedAt: null },
        orderBy: { iterationNo: 'desc' },
      });
      if (!it || !it.sentDate || it.result !== 'menunggu')
        fail(
          'NO_OPEN_ITERATION',
          'Tidak ada iterasi sampel terkirim yang menunggu tanggapan.',
        );
      if (dto.result === 'revisi' && !dto.revisionNotes)
        fail('REVISION_NOTES_REQUIRED', 'Catatan revisi wajib diisi.');
      if (dto.result === 'disetujui') {
        if (!dto.approvalDocId)
          fail(
            'APPROVAL_DOC_REQUIRED',
            'Persetujuan wajib disertai Berita Acara yang sudah terunggah.',
          );
        else if (
          !(await this.docLinkedToProduct(
            tx,
            BigInt(dto.approvalDocId),
            productId,
          ))
        )
          fail(
            'APPROVAL_DOC_REQUIRED',
            'Berita Acara harus berupa dokumen aktif yang tertaut ke produk ini.',
          );
      }
      const after = await tx.sampleIteration.update({
        where: { id: it!.id },
        data: {
          result: dto.result,
          clientResponseDate: new Date(`${dto.clientResponseDate}T00:00:00Z`),
          revisionNotes: dto.revisionNotes,
          approvalDocId: dto.approvalDocId
            ? BigInt(dto.approvalDocId)
            : undefined,
        },
      });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: productId,
          action: 'product.sample_response',
          before: { result: it!.result },
          after: { iterationNo: after.iterationNo, result: after.result },
        },
        tx,
      );
      return after;
    });
  }
}
