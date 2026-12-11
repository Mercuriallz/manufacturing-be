import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

export const PO_TYPES = [
  'sekaligus',
  'induk',
  'parsial',
  'bpom',
  'desain',
  'tambahan',
] as const;
export const PO_STATUSES = [
  'draft',
  'verifikasi',
  'menunggu_approval',
  'menunggu_ttd_klien',
  'aktif',
  'dalam_pembatalan',
  'selesai',
  'batal',
] as const;

/** Uang dan qty selalu string desimal (aturan emas #9), tidak pernah number. */
const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'format uang tidak valid');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid')
  .refine((v) => Number(v) > 0, 'qty harus lebih dari 0');
const pct = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'format persen tidak valid');
const date = z.iso.date();

export const itemInput = z.object({
  productId: idString,
  /** Untuk PO Parsial: item PO Induk yang dipenuhi. Kosong = dicocokkan dari produk. */
  parentItemId: idString.optional(),
  qtyOrdered: qty,
  uom: z.string().trim().min(1).max(20),
  unitPrice: money.optional(),
  tolerancePct: pct.optional(),
  plannedProductionDate: date.optional(),
  plannedDeliveryDate: date.optional(),
});

/** `status`, `poNo`, `frozen`, `approvedDate`, `totalValue` (PO beritem) tidak diterima dari klien. */
export class CreatePoDto extends createZodDto(
  z.object({
    poType: z.enum(PO_TYPES),
    clientId: idString,
    projectId: idString.optional(),
    agreementId: idString.optional(),
    parentPoId: idString.optional(),
    stageNo: z.number().int().min(1).max(999).optional(),
    paymentTerms: z.string().trim().max(2000).optional(),
    depositPct: pct.optional(),
    dpPct: pct.optional(),
    /** Hanya untuk PO tanpa item (BPOM, Desain). PO beritem dihitung dari subtotal item. */
    totalValue: money.optional(),
    items: z.array(itemInput).max(200).default([]),
  }),
) {}

export class UpdatePoDto extends createZodDto(
  z
    .object({
      projectId: idString.nullable(),
      agreementId: idString.nullable(),
      paymentTerms: z.string().trim().max(2000).nullable(),
      depositPct: pct.nullable(),
      dpPct: pct.nullable(),
      totalValue: money,
      clientSignedDate: date.nullable(),
    })
    .partial()
    .strict(),
) {}

export class AddItemDto extends createZodDto(itemInput) {}
export class UpdateItemDto extends createZodDto(
  itemInput.omit({ productId: true }).partial().strict(),
) {}

export class CreateStageDto extends createZodDto(
  z.object({
    stageNo: z.number().int().min(1).max(999),
    plannedQty: qty,
    plannedDate: date.optional(),
  }),
) {}

export class ListPoDto extends createZodDto(
  paginationSchema.extend({
    clientId: idString.optional(),
    poType: z.enum(PO_TYPES).optional(),
    status: z.enum(PO_STATUSES).optional(),
    parentPoId: idString.optional(),
  }),
) {}
