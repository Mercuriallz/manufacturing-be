import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  ReconciliationsReconType,
  ReconciliationsStatus,
} from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
/** Uang dan qty selalu string desimal (aturan emas #9). */
const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'format uang tidak valid');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid');

export class ListReconciliationsDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(ReconciliationsStatus).optional(),
    reconType: z.enum(ReconciliationsReconType).optional(),
    poId: idString.optional(),
    depositId: idString.optional(),
  }),
) {}

const fields = {
  batchId: idString.nullable().optional(),
  depositId: idString.nullable().optional(),
  calculationBasis: z.string().trim().min(1).max(4000).optional(),
  qtyInitial: qty.nullable().optional(),
  qtyActual: qty.nullable().optional(),
  adjustmentValue: money.nullable().optional(),
};

/** `status`, `qtyDiff`, `settledDate`, dan approval tidak diterima dari klien; selisih qty dihitung sistem. */
export class CreateReconciliationDto extends createZodDto(
  z
    .object({
      poId: idString,
      reconType: z.enum(ReconciliationsReconType),
      ...fields,
    })
    .strict(),
) {}

export class UpdateReconciliationDto extends createZodDto(
  z
    .object({
      reconType: z.enum(ReconciliationsReconType).optional(),
      ...fields,
    })
    .strict(),
) {}

/** Tanggal penyelesaian dicatat orang (tanggal peristiwa). Jenis berdampak uang butuh transaksi + bukti. */
export class SettleReconciliationDto extends createZodDto(
  z.object({ settledDate: date, proofDocId: idString.optional() }).strict(),
) {}
