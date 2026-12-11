import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';

/** Jenis transaksi yang sudah memanggil Approval Workflow. Jenis baru ditambah bersama modulnya (invoice, Deposit, dst). */
export const WORKFLOW_TRANSACTION_TYPES = [
  'agreement',
  'po',
  'purchase_request',
  'stock_opname',
] as const;

/** Uang selalu string desimal (aturan emas #9). */
const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'format uang tidak valid');

const step = z.object({
  stepKind: z.enum(['periksa', 'setujui']),
  roleId: idString,
});
const body = {
  minValue: money.nullable().optional(),
  maxValue: money.nullable().optional(),
  mode: z.enum(['salah_satu', 'semua_berurutan']),
  isActive: z.boolean().default(true),
  steps: z.array(step).min(1).max(10),
};

export class CreateApprovalWorkflowDto extends createZodDto(
  z.object({ transactionType: z.enum(WORKFLOW_TRANSACTION_TYPES), ...body }),
) {}
/** Jenis transaksi tidak berubah; ganti alur dengan membuat baru dan menonaktifkan yang lama. */
export class UpdateApprovalWorkflowDto extends createZodDto(
  z.object(body).strict(),
) {}
