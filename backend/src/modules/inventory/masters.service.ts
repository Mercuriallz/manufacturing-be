import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { DocumentsService } from '../documents/documents.service';
import { err } from '../finance/finance.util';
import {
  CreateLocationDto,
  CreatePackagingDto,
  CreateRawMaterialDto,
  CreateSupplierDto,
  ListLocationsDto,
  ListPackagingDto,
  ListRawMaterialsDto,
  ListSuppliersDto,
  UpdateLocationDto,
  UpdatePackagingDto,
  UpdateRawMaterialDto,
  UpdateSupplierDto,
} from './inventory.dto';

type Subject =
  'Supplier' | 'RawMaterial' | 'PackagingItem' | 'InventoryLocation';
const D = (v: string) => new Prisma.Decimal(v);

/** Master persediaan (FR-IN-01): pemasok, lokasi, bahan baku, dan kemasan (umum atau khusus klien). */
@Injectable()
export class MastersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly documents: DocumentsService,
  ) {}

  private where<T>(
    ability: AppAbility,
    subject: Subject,
    action: 'read' | 'update',
  ) {
    return accessibleWhere(ability, action, subject) as T;
  }

  /** Stok per item: fisik, teralokasi, tersedia (hanya lot lulus mutu dan belum kedaluwarsa) — FR-IN-04. */
  private async stockOf(itemType: string, ids: bigint[]) {
    const lots = await this.prisma.client.inventoryBatch.findMany({
      where: { itemType, itemId: { in: ids }, deletedAt: null },
      select: {
        itemId: true,
        qtyOnHand: true,
        qtyAllocated: true,
        qualityStatus: true,
        expiryDate: true,
      },
    });
    const today = this.clock.today();
    const out = new Map<
      string,
      {
        physical: Prisma.Decimal;
        allocated: Prisma.Decimal;
        available: Prisma.Decimal;
      }
    >();
    for (const id of ids)
      out.set(String(id), {
        physical: D('0'),
        allocated: D('0'),
        available: D('0'),
      });
    for (const l of lots) {
      const s = out.get(String(l.itemId))!;
      s.physical = s.physical.plus(l.qtyOnHand);
      s.allocated = s.allocated.plus(l.qtyAllocated);
      if (
        l.qualityStatus === 'lulus' &&
        !(l.expiryDate && l.expiryDate <= today)
      )
        s.available = s.available.plus(l.qtyOnHand.minus(l.qtyAllocated));
    }
    return (id: bigint) => {
      const s = out.get(String(id))!;
      return {
        physical: s.physical.toString(),
        allocated: s.allocated.toString(),
        available: s.available.toString(),
      };
    };
  }

  private async dupCode(
    tx: DbTx,
    table: 'rawMaterial' | 'packagingItem' | 'inventoryLocation',
    code: string,
  ) {
    const n = await (
      tx[table] as unknown as { count: (a: unknown) => Promise<number> }
    ).count({
      where: { code },
    });
    if (n)
      throw err('CODE_DUPLICATE', `Kode ${code} sudah dipakai.`, {
        type: table,
        id: '0',
      });
  }

  private async assertSupplier(tx: DbTx, id?: string | null) {
    if (!id) return;
    const s = await tx.supplier.findFirst({
      where: { id: BigInt(id), deletedAt: null },
      select: { id: true },
    });
    if (!s)
      throw err('SUPPLIER_NOT_FOUND', 'Pemasok tidak ditemukan.', {
        type: 'suppliers',
        id,
      });
  }

  // ---- suppliers ----
  async listSuppliers(q: ListSuppliersDto, ability: AppAbility) {
    const where: Prisma.SupplierWhereInput = {
      AND: [
        this.where<Prisma.SupplierWhereInput>(ability, 'Supplier', 'read'),
        { deletedAt: null },
        ...(q.q
          ? [{ name: { contains: q.q, mode: 'insensitive' as const } }]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.supplier.findMany({
        where,
        orderBy: { name: 'asc' },
        ...skipTake(q),
      }),
      this.prisma.client.supplier.count({ where }),
    ]);
    return paginated(rows, total, q);
  }
  async getSupplier(id: bigint, ability: AppAbility) {
    const r = await this.prisma.client.supplier.findFirst({
      where: {
        AND: [
          { id },
          { deletedAt: null },
          this.where<Prisma.SupplierWhereInput>(ability, 'Supplier', 'read'),
        ],
      },
    });
    return r ?? notFound('Pemasok');
  }
  async createSupplier(dto: CreateSupplierDto, ability: AppAbility) {
    const row = await this.prisma.client.$transaction(async (tx) => {
      const r = await tx.supplier.create({
        data: { name: dto.name, contact: dto.contact ?? null },
      });
      await this.activity.record(
        {
          entityType: 'suppliers',
          entityId: r.id,
          action: 'supplier.created',
          after: r,
        },
        tx,
      );
      return r;
    });
    return this.getSupplier(row.id, ability);
  }
  async updateSupplier(
    id: bigint,
    dto: UpdateSupplierDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.supplier.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where<Prisma.SupplierWhereInput>(
              ability,
              'Supplier',
              'update',
            ),
          ],
        },
      });
      if (!before) return notFound('Pemasok');
      const after = await tx.supplier.update({ where: { id }, data: dto });
      await this.activity.record(
        {
          entityType: 'suppliers',
          entityId: id,
          action: 'supplier.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.getSupplier(id, ability);
  }

  // ---- locations ----
  async listLocations(q: ListLocationsDto, ability: AppAbility) {
    const where: Prisma.InventoryLocationWhereInput = {
      AND: [
        this.where<Prisma.InventoryLocationWhereInput>(
          ability,
          'InventoryLocation',
          'read',
        ),
        { deletedAt: null },
        ...(q.q
          ? [
              {
                OR: [
                  { name: { contains: q.q, mode: 'insensitive' as const } },
                  { code: { contains: q.q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.inventoryLocation.findMany({
        where,
        orderBy: { code: 'asc' },
        ...skipTake(q),
      }),
      this.prisma.client.inventoryLocation.count({ where }),
    ]);
    return paginated(rows, total, q);
  }
  async getLocation(id: bigint, ability: AppAbility) {
    const r = await this.prisma.client.inventoryLocation.findFirst({
      where: {
        AND: [
          { id },
          { deletedAt: null },
          this.where<Prisma.InventoryLocationWhereInput>(
            ability,
            'InventoryLocation',
            'read',
          ),
        ],
      },
    });
    return r ?? notFound('Lokasi');
  }
  async createLocation(dto: CreateLocationDto, ability: AppAbility) {
    const row = await this.prisma.client.$transaction(async (tx) => {
      await this.dupCode(tx, 'inventoryLocation', dto.code);
      const r = await tx.inventoryLocation.create({
        data: { code: dto.code, name: dto.name },
      });
      await this.activity.record(
        {
          entityType: 'inventory_locations',
          entityId: r.id,
          action: 'location.created',
          after: r,
        },
        tx,
      );
      return r;
    });
    return this.getLocation(row.id, ability);
  }
  async updateLocation(
    id: bigint,
    dto: UpdateLocationDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.inventoryLocation.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where<Prisma.InventoryLocationWhereInput>(
              ability,
              'InventoryLocation',
              'update',
            ),
          ],
        },
      });
      if (!before) return notFound('Lokasi');
      const after = await tx.inventoryLocation.update({
        where: { id },
        data: dto,
      });
      await this.activity.record(
        {
          entityType: 'inventory_locations',
          entityId: id,
          action: 'location.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.getLocation(id, ability);
  }

  // ---- raw materials ----
  async listRawMaterials(q: ListRawMaterialsDto, ability: AppAbility) {
    const where: Prisma.RawMaterialWhereInput = {
      AND: [
        this.where<Prisma.RawMaterialWhereInput>(
          ability,
          'RawMaterial',
          'read',
        ),
        { deletedAt: null },
        ...(q.supplierId ? [{ defaultSupplierId: BigInt(q.supplierId) }] : []),
        ...(q.q
          ? [
              {
                OR: [
                  { name: { contains: q.q, mode: 'insensitive' as const } },
                  { code: { contains: q.q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.rawMaterial.findMany({
        where,
        orderBy: { code: 'asc' },
        ...skipTake(q),
      }),
      this.prisma.client.rawMaterial.count({ where }),
    ]);
    const stock = await this.stockOf(
      'raw_material',
      rows.map((r) => r.id),
    );
    return paginated(
      rows.map((r) => ({ ...r, stock: stock(r.id) })),
      total,
      q,
    );
  }
  async getRawMaterial(id: bigint, ability: AppAbility) {
    const r = await this.prisma.client.rawMaterial.findFirst({
      where: {
        AND: [
          { id },
          { deletedAt: null },
          this.where<Prisma.RawMaterialWhereInput>(
            ability,
            'RawMaterial',
            'read',
          ),
        ],
      },
    });
    if (!r) return notFound('Bahan baku');
    return { ...r, stock: (await this.stockOf('raw_material', [r.id]))(r.id) };
  }
  async createRawMaterial(dto: CreateRawMaterialDto, ability: AppAbility) {
    const row = await this.prisma.client.$transaction(async (tx) => {
      await this.dupCode(tx, 'rawMaterial', dto.code);
      await this.assertSupplier(tx, dto.defaultSupplierId);
      const r = await tx.rawMaterial.create({
        data: {
          code: dto.code,
          name: dto.name,
          category: dto.category ?? null,
          specification: dto.specification ?? null,
          uom: dto.uom,
          defaultSupplierId: dto.defaultSupplierId
            ? BigInt(dto.defaultSupplierId)
            : null,
          minStock: dto.minStock ? D(dto.minStock) : null,
        },
      });
      await this.activity.record(
        {
          entityType: 'raw_materials',
          entityId: r.id,
          action: 'raw_material.created',
          after: r,
        },
        tx,
      );
      return r;
    });
    return this.getRawMaterial(row.id, ability);
  }
  async updateRawMaterial(
    id: bigint,
    dto: UpdateRawMaterialDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.rawMaterial.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where<Prisma.RawMaterialWhereInput>(
              ability,
              'RawMaterial',
              'update',
            ),
          ],
        },
      });
      if (!before) return notFound('Bahan baku');
      await this.assertSupplier(tx, dto.defaultSupplierId);
      const { defaultSupplierId, minStock, ...rest } = dto;
      const after = await tx.rawMaterial.update({
        where: { id },
        data: {
          ...rest,
          ...(defaultSupplierId !== undefined && {
            defaultSupplierId: defaultSupplierId
              ? BigInt(defaultSupplierId)
              : null,
          }),
          ...(minStock !== undefined && {
            minStock: minStock ? D(minStock) : null,
          }),
        },
      });
      await this.activity.record(
        {
          entityType: 'raw_materials',
          entityId: id,
          action: 'raw_material.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.getRawMaterial(id, ability);
  }

  // ---- packaging ----
  async listPackaging(q: ListPackagingDto, ability: AppAbility) {
    const where: Prisma.PackagingItemWhereInput = {
      AND: [
        this.where<Prisma.PackagingItemWhereInput>(
          ability,
          'PackagingItem',
          'read',
        ),
        { deletedAt: null },
        ...(q.clientId ? [{ clientId: BigInt(q.clientId) }] : []),
        ...(q.productId ? [{ productId: BigInt(q.productId) }] : []),
        ...(q.clientSpecific
          ? [{ isClientSpecific: q.clientSpecific === 'true' }]
          : []),
        ...(q.q
          ? [
              {
                OR: [
                  { name: { contains: q.q, mode: 'insensitive' as const } },
                  { code: { contains: q.q, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.client.packagingItem.findMany({
        where,
        orderBy: { code: 'asc' },
        ...skipTake(q),
      }),
      this.prisma.client.packagingItem.count({ where }),
    ]);
    const stock = await this.stockOf(
      'packaging',
      rows.map((r) => r.id),
    );
    return paginated(
      rows.map((r) => ({ ...r, stock: stock(r.id) })),
      total,
      q,
    );
  }
  async getPackaging(id: bigint, ability: AppAbility) {
    const r = await this.prisma.client.packagingItem.findFirst({
      where: {
        AND: [
          { id },
          { deletedAt: null },
          this.where<Prisma.PackagingItemWhereInput>(
            ability,
            'PackagingItem',
            'read',
          ),
        ],
      },
    });
    if (!r) return notFound('Kemasan');
    return { ...r, stock: (await this.stockOf('packaging', [r.id]))(r.id) };
  }
  /**
   * Hapus kemasan dari daftar (arsip: baris tetap ada dengan `deleted_at`, riwayat aktivitas tetap). Ditolak selama
   * masih dipakai: ada lot/stok, BOM, Purchase Request, atau dipilih sebagai kemasan produk.
   */
  async removePackaging(id: bigint, ability: AppAbility) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.packagingItem.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where<Prisma.PackagingItemWhereInput>(
              ability,
              'PackagingItem',
              'update',
            ),
          ],
        },
      });
      if (!before) return notFound('Kemasan');
      const live = { deletedAt: null };
      const ref = { itemType: 'packaging', itemId: id };
      const [lots, boms, requests, products] = await Promise.all([
        tx.inventoryBatch.count({ where: { ...ref, ...live } }),
        tx.productBom.count({ where: { ...ref, ...live } }),
        tx.purchaseRequestItem.count({ where: { ...ref, ...live } }),
        tx.product.count({ where: { packagingItemId: id, ...live } }),
      ]);
      const used = [
        lots && `${lots} lot`,
        boms && `${boms} baris BOM`,
        requests && `${requests} Purchase Request`,
        products && `${products} produk`,
      ].filter(Boolean);
      if (used.length)
        throw err(
          'PACKAGING_IN_USE',
          `Kemasan ini masih dipakai (${used.join(', ')}), jadi tidak bisa dihapus.`,
          { type: 'packaging_items', id: String(id) },
        );
      const after = await tx.packagingItem.update({
        where: { id },
        data: { deletedAt: this.clock.now() },
      });
      await this.activity.record(
        {
          entityType: 'packaging_items',
          entityId: id,
          action: 'packaging.deleted',
          before,
          after,
        },
        tx,
      );
    });
  }

  /** URL tampil gambar kemasan untuk Ops (izin baca kemasan sudah diperiksa lewat getPackaging). */
  async packagingImageUrl(id: bigint, ability: AppAbility) {
    const item = await this.getPackaging(id, ability);
    const url = item.imageDocId
      ? await this.documents.inlineUrlOfLatest(BigInt(item.imageDocId))
      : null;
    if (!url) return notFound('Gambar kemasan');
    return { url };
  }

  /** Gambar kemasan harus dokumen aktif yang versi terbarunya berupa gambar. */
  private async assertImageDoc(
    tx: DbTx,
    imageDocId: string | null | undefined,
  ) {
    if (!imageDocId) return;
    const doc = await tx.document.findFirst({
      where: { id: BigInt(imageDocId), deletedAt: null },
      include: {
        documentVersionsByDocument: {
          where: { deletedAt: null },
          orderBy: { versionNo: 'desc' },
          take: 1,
          select: { mimeType: true },
        },
      },
    });
    const mime = doc?.documentVersionsByDocument[0]?.mimeType ?? '';
    if (!doc)
      throw err('IMAGE_DOC_NOT_FOUND', 'Dokumen gambar tidak ditemukan.', {
        type: 'documents',
        id: imageDocId,
      });
    if (!mime.startsWith('image/'))
      throw err(
        'IMAGE_DOC_NOT_IMAGE',
        'Gambar kemasan harus berupa berkas gambar (JPEG, PNG, atau WebP).',
        { type: 'documents', id: imageDocId },
      );
  }
  async createPackaging(dto: CreatePackagingDto, ability: AppAbility) {
    const row = await this.prisma.client.$transaction(async (tx) => {
      await this.dupCode(tx, 'packagingItem', dto.code);
      await this.assertSupplier(tx, dto.supplierId);
      const ref = { type: 'packaging_items', id: '0' };
      if (dto.isClientSpecific) {
        if (!dto.clientId || !dto.productId)
          throw err(
            'PACKAGING_CLIENT_PRODUCT_REQUIRED',
            'Kemasan khusus klien wajib memiliki klien dan produk.',
            ref,
          );
        const product = await tx.product.findFirst({
          where: {
            id: BigInt(dto.productId),
            clientId: BigInt(dto.clientId),
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!product)
          throw err(
            'PRODUCT_CLIENT_MISMATCH',
            'Produk tidak ditemukan pada klien tersebut.',
            ref,
          );
      } else if (dto.clientId || dto.productId)
        throw err(
          'PACKAGING_NOT_SPECIFIC',
          'Klien/produk hanya untuk kemasan khusus klien.',
          ref,
        );
      const r = await tx.packagingItem.create({
        data: {
          code: dto.code,
          name: dto.name,
          packagingType: dto.packagingType ?? null,
          size: dto.size ?? null,
          supplierId: dto.supplierId ? BigInt(dto.supplierId) : null,
          isClientSpecific: dto.isClientSpecific,
          clientId: dto.clientId ? BigInt(dto.clientId) : null,
          productId: dto.productId ? BigInt(dto.productId) : null,
          minStock: dto.minStock ? D(dto.minStock) : null,
        },
      });
      await this.activity.record(
        {
          entityType: 'packaging_items',
          entityId: r.id,
          action: 'packaging.created',
          after: r,
        },
        tx,
      );
      return r;
    });
    return this.getPackaging(row.id, ability);
  }
  async updatePackaging(
    id: bigint,
    dto: UpdatePackagingDto,
    ability: AppAbility,
  ) {
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.packagingItem.findFirst({
        where: {
          AND: [
            { id },
            { deletedAt: null },
            this.where<Prisma.PackagingItemWhereInput>(
              ability,
              'PackagingItem',
              'update',
            ),
          ],
        },
      });
      if (!before) return notFound('Kemasan');
      await this.assertSupplier(tx, dto.supplierId);
      await this.assertImageDoc(tx, dto.imageDocId);
      const { supplierId, minStock, imageDocId, ...rest } = dto;
      const after = await tx.packagingItem.update({
        where: { id },
        data: {
          ...rest,
          ...(imageDocId !== undefined && {
            imageDocId: imageDocId ? BigInt(imageDocId) : null,
          }),
          ...(supplierId !== undefined && {
            supplierId: supplierId ? BigInt(supplierId) : null,
          }),
          ...(minStock !== undefined && {
            minStock: minStock ? D(minStock) : null,
          }),
        },
      });
      await this.activity.record(
        {
          entityType: 'packaging_items',
          entityId: id,
          action: 'packaging.updated',
          before,
          after,
        },
        tx,
      );
    });
    return this.getPackaging(id, ability);
  }
}
