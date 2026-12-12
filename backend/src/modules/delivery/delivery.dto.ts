import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  DeliveriesMethod,
  DeliveriesStatus,
} from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'format qty tidak valid');

export class ListDeliveriesDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(DeliveriesStatus).optional(),
    method: z.enum(DeliveriesMethod).optional(),
    poId: idString.optional(),
    clientId: idString.optional(),
  }),
) {}

const item = z.object({ batchId: idString, qty }).strict();

/** `status`, `poItemId`, dan nilai turunan tidak diterima dari klien; item PO diturunkan dari Batch. */
export class CreateDeliveryDto extends createZodDto(
  z
    .object({
      poId: idString,
      method: z.enum(DeliveriesMethod),
      plannedDate: date.optional(),
      location: z.string().trim().min(1).max(500).optional(),
      items: z.array(item).min(1),
    })
    .strict(),
) {}

/** Rencana hanya dapat diubah saat "disiapkan". Item diganti utuh bila `items` dikirim. */
export class UpdateDeliveryDto extends createZodDto(
  z
    .object({
      method: z.enum(DeliveriesMethod).optional(),
      plannedDate: date.nullable().optional(),
      location: z.string().trim().min(1).max(500).nullable().optional(),
      items: z.array(item).min(1).optional(),
    })
    .strict(),
) {}

/** Tanggal terima = tanggal peristiwa dari BA (dasar klaim 7 Hari Kalender, DL-05). BA wajib. */
export class RecordHandoverDto extends createZodDto(
  z
    .object({
      receivedDate: date,
      receiverName: z.string().trim().min(1).max(200),
      baDocId: idString,
    })
    .strict(),
) {}
