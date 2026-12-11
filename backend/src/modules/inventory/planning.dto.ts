import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const itemType = z.enum(['raw_material', 'packaging']);
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid')
  .refine((v) => Number(v) > 0, 'qty harus lebih dari 0');

/** Mengganti seluruh BOM produk (daftar lengkap, bukan tambal sulam). */
export class ReplaceBomDto extends createZodDto(
  z
    .object({
      lines: z
        .array(
          z
            .object({
              itemType,
              itemId: idString,
              qtyPerUnit: qty,
              uom: z.string().trim().min(1).max(32),
            })
            .strict(),
        )
        .max(200),
    })
    .strict(),
) {}

// ---- Purchase Request ----
const prItem = z.object({ itemType, itemId: idString, qty }).strict();
export class ListPurchaseRequestsDto extends createZodDto(
  paginationSchema.extend({
    status: z
      .enum(['draft', 'diajukan', 'disetujui', 'dipesan', 'diterima', 'batal'])
      .optional(),
    poItemId: idString.optional(),
  }),
) {}
export class CreatePurchaseRequestDto extends createZodDto(
  z
    .object({
      poItemId: idString.optional(),
      items: z.array(prItem).min(1).max(100),
    })
    .strict(),
) {}
export class UpdatePurchaseRequestDto extends createZodDto(
  z
    .object({
      poItemId: idString.nullable().optional(),
      items: z.array(prItem).min(1).max(100).optional(),
    })
    .strict(),
) {}

// ---- Stock opname ----
export class ListStockOpnamesDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(['draft', 'dihitung', 'disetujui']).optional(),
  }),
) {}
export class CreateStockOpnameDto extends createZodDto(
  z
    .object({
      opnameDate: z.iso.date(),
      /** Kosong = semua lokasi. */
      locationId: idString.optional(),
    })
    .strict(),
) {}
export class RecordCountsDto extends createZodDto(
  z
    .object({
      counts: z
        .array(
          z
            .object({
              lineId: idString,
              /** Hasil hitung fisik; 0 diperbolehkan (stok hilang). */
              qtyCounted: z
                .string()
                .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid'),
            })
            .strict(),
        )
        .min(1)
        .max(1000),
    })
    .strict(),
) {}

export class StockAlertsQueryDto extends createZodDto(
  z.object({
    type: z
      .enum([
        'below_min',
        'insufficient_for_plan',
        'expiring_soon',
        'expired_with_stock',
        'unused_special_packaging',
      ])
      .optional(),
  }),
) {}

/** Pilihan item PO untuk dialog alokasi lot. */
export class AllocationTargetsQueryDto extends createZodDto(
  z.object({ inventoryBatchId: idString }).strict(),
) {}
