import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  ProductionBatchesStatus,
  QcRecordsStatus,
} from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
/** Qty selalu string desimal (aturan emas #9), maksimal 3 desimal. */
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid')
  .refine((v) => Number(v) > 0, 'qty harus lebih dari 0');

export class ListBatchesDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(ProductionBatchesStatus).optional(),
    productionRecordId: idString.optional(),
    poId: idString.optional(),
    productId: idString.optional(),
    clientId: idString.optional(),
  }),
) {}

/** `status`, `qtyActual`, `excessClientApproved` tidak diterima; status lewat transisi. */
export class CreateBatchDto extends createZodDto(
  z
    .object({
      productionRecordId: idString,
      batchNo: z.string().trim().min(1).max(64),
      qtyPlanned: qty,
      productionDate: date.optional(),
    })
    .strict(),
) {}

export class UpdateBatchDto extends createZodDto(
  z
    .object({
      batchNo: z.string().trim().min(1).max(64).optional(),
      qtyPlanned: qty.optional(),
      productionDate: date.nullable().optional(),
      qtyActual: qty.optional(),
      deviationNotes: z.string().trim().max(2000).nullable().optional(),
    })
    .strict(),
) {}

export class SetBatchDelayReasonDto extends createZodDto(
  z
    .object({
      delayReasonId: idString.nullable(),
      note: z.string().trim().max(2000).optional(),
    })
    .strict(),
) {}

/** Persetujuan klien atas kelebihan qty (BR-08) wajib berbukti. */
export class ExcessApprovalDto extends createZodDto(
  z.object({ evidenceDocId: idString }).strict(),
) {}

export class ListQcDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(QcRecordsStatus).optional(),
    batchId: idString.optional(),
  }),
) {}

export class UpdateQcDto extends createZodDto(
  z
    .object({
      qcDate: date.nullable().optional(),
      result: z.string().trim().max(4000).nullable().optional(),
      resultDocId: idString.nullable().optional(),
    })
    .strict(),
) {}

export class ListRetainedDto extends createZodDto(
  paginationSchema.extend({ batchId: idString.optional() }),
) {}

export class CreateRetainedDto extends createZodDto(
  z
    .object({
      batchId: idString,
      qty,
      locationId: idString.optional(),
      retainUntil: date,
    })
    .strict(),
) {}

export class UpdateRetainedDto extends createZodDto(
  z
    .object({
      qty: qty.optional(),
      locationId: idString.nullable().optional(),
      retainUntil: date.optional(),
    })
    .strict(),
) {}
