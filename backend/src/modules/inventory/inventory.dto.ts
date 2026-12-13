import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
const itemType = z.enum(['raw_material', 'packaging']);
/** Qty positif; maksimal 3 desimal, string (aturan emas #9). */
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid')
  .refine((v) => Number(v) > 0, 'qty harus lebih dari 0');
/** Qty bertanda: hanya untuk penyesuaian. */
const signedQty = z
  .string()
  .regex(/^-?\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid')
  .refine((v) => Number(v) !== 0, 'qty tidak boleh 0');
const text = (n: number) => z.string().trim().min(1).max(n);

export const TXN_TYPES = [
  'masuk',
  'keluar',
  'pakai',
  'retur',
  'penyesuaian',
  'rusak',
  'kedaluwarsa',
  'pindah',
] as const;

// ---- master ----
export class ListSuppliersDto extends createZodDto(paginationSchema) {}
export class CreateSupplierDto extends createZodDto(
  z.object({ name: text(200), contact: text(500).optional() }).strict(),
) {}
export class UpdateSupplierDto extends createZodDto(
  z
    .object({
      name: text(200).optional(),
      contact: text(500).nullable().optional(),
    })
    .strict(),
) {}

export class ListLocationsDto extends createZodDto(paginationSchema) {}
export class CreateLocationDto extends createZodDto(
  z.object({ code: text(32), name: text(200) }).strict(),
) {}
export class UpdateLocationDto extends createZodDto(
  z.object({ name: text(200).optional() }).strict(),
) {}

export class ListRawMaterialsDto extends createZodDto(
  paginationSchema.extend({ supplierId: idString.optional() }),
) {}
export class CreateRawMaterialDto extends createZodDto(
  z
    .object({
      code: text(64),
      name: text(200),
      category: text(100).optional(),
      specification: z.string().trim().max(2000).optional(),
      uom: text(32),
      defaultSupplierId: idString.optional(),
      minStock: z
        .string()
        .regex(/^\d{1,15}(\.\d{1,3})?$/)
        .optional(),
    })
    .strict(),
) {}
export class UpdateRawMaterialDto extends createZodDto(
  z
    .object({
      name: text(200).optional(),
      category: text(100).nullable().optional(),
      specification: z.string().trim().max(2000).nullable().optional(),
      defaultSupplierId: idString.nullable().optional(),
      minStock: z
        .string()
        .regex(/^\d{1,15}(\.\d{1,3})?$/)
        .nullable()
        .optional(),
    })
    .strict(),
) {}

export class ListPackagingDto extends createZodDto(
  paginationSchema.extend({
    clientId: idString.optional(),
    productId: idString.optional(),
    clientSpecific: z.enum(['true', 'false']).optional(),
  }),
) {}
export class CreatePackagingDto extends createZodDto(
  z
    .object({
      code: text(64),
      name: text(200),
      packagingType: text(100).optional(),
      size: text(100).optional(),
      supplierId: idString.optional(),
      isClientSpecific: z.boolean().default(false),
      clientId: idString.optional(),
      productId: idString.optional(),
      minStock: z
        .string()
        .regex(/^\d{1,15}(\.\d{1,3})?$/)
        .optional(),
    })
    .strict(),
) {}
export class UpdatePackagingDto extends createZodDto(
  z
    .object({
      name: text(200).optional(),
      packagingType: text(100).nullable().optional(),
      size: text(100).nullable().optional(),
      supplierId: idString.nullable().optional(),
      minStock: z
        .string()
        .regex(/^\d{1,15}(\.\d{1,3})?$/)
        .nullable()
        .optional(),
      /** Gambar kemasan: dokumen gambar (jpeg/png/webp) yang sudah diunggah; null menghapus gambar. */
      imageDocId: idString.nullable().optional(),
    })
    .strict(),
) {}

// ---- lot, transaksi, alokasi ----
export class ListLotsDto extends createZodDto(
  paginationSchema.extend({
    itemType: itemType.optional(),
    itemId: idString.optional(),
    qualityStatus: z
      .enum(['karantina', 'lulus', 'ditolak', 'kedaluwarsa'])
      .optional(),
    locationId: idString.optional(),
    /** Lot yang kedaluwarsa dalam N hari ke depan (termasuk yang sudah lewat). */
    expiringInDays: z.coerce.number().int().min(0).max(3650).optional(),
  }),
) {}

/** Penerimaan membuat lot baru berstatus karantina, plus transaksi `masuk` (BR-17: saldo hanya dari transaksi). */
export class ReceiveStockDto extends createZodDto(
  z
    .object({
      itemType,
      itemId: idString,
      supplierLotNo: text(100).optional(),
      receivedDate: date,
      expiryDate: date.optional(),
      locationId: idString.optional(),
      qty,
      poId: idString.optional(),
      evidenceDocId: idString.optional(),
      notes: z.string().trim().max(2000).optional(),
    })
    .strict(),
) {}

export class ListTransactionsDto extends createZodDto(
  paginationSchema.extend({
    inventoryBatchId: idString.optional(),
    txnType: z.enum([...TXN_TYPES, 'opname']).optional(),
    poId: idString.optional(),
    productionBatchId: idString.optional(),
  }),
) {}

/**
 * Satu-satunya jalur mengubah stok (BR-17). Tanda qty ditentukan jenis transaksi; hanya `penyesuaian` bertanda.
 * `opname` tidak diterima di sini: ia lahir dari persetujuan stock opname.
 */
export class CreateTransactionDto extends createZodDto(
  z
    .object({
      inventoryBatchId: idString,
      txnType: z.enum(TXN_TYPES),
      qty: signedQty,
      poId: idString.optional(),
      productionBatchId: idString.optional(),
      toLocationId: idString.optional(),
      evidenceDocId: idString.optional(),
      notes: z.string().trim().max(2000).optional(),
    })
    .strict(),
) {}

export class ListAllocationsDto extends createZodDto(
  paginationSchema.extend({
    inventoryBatchId: idString.optional(),
    poItemId: idString.optional(),
    status: z.enum(['aktif', 'dipakai', 'dilepas']).optional(),
  }),
) {}
export class CreateAllocationDto extends createZodDto(
  z.object({ inventoryBatchId: idString, poItemId: idString, qty }).strict(),
) {}
