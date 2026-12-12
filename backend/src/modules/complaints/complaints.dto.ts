import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ComplaintsStatus, ComplaintsType } from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

export class ListComplaintsDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(ComplaintsStatus).optional(),
    type: z.enum(ComplaintsType).optional(),
    clientId: idString.optional(),
    poId: idString.optional(),
    batchId: idString.optional(),
    deliveryId: idString.optional(),
    /** `1` = hanya yang terbuka (belum selesai/ditolak). */
    open: z.enum(['0', '1']).optional(),
    /** `1` = hanya komplain jenis terlihat yang dilaporkan di luar batas klaim. */
    outsideWindow: z.enum(['0', '1']).optional(),
    q: z.string().trim().max(200).optional(),
  }),
) {}

/**
 * `status`, `ticketNo`, `withinClaimWindow`, dan `resolvedDate` tidak diterima dari klien. Klien dan PO diturunkan dari
 * penyerahan/Batch; `clientId` hanya dipakai untuk komplain tanpa PO (jenis "lainnya").
 */
export class CreateComplaintDto extends createZodDto(
  z
    .object({
      type: z.enum(ComplaintsType),
      /** Tanggal klien menyampaikan keluhan (tanggal peristiwa, bukan tanggal input). */
      reportedDate: z.iso.date(),
      description: z.string().trim().min(1).max(4000),
      clientId: idString.optional(),
      poId: idString.optional(),
      batchId: idString.optional(),
      deliveryId: idString.optional(),
    })
    .strict(),
) {}

/** Uraian dan resolusi dapat diubah selama tiket belum final. Tautan dan jenis tidak berubah (menentukan batas klaim). */
export class UpdateComplaintDto extends createZodDto(
  z
    .object({
      description: z.string().trim().min(1).max(4000).optional(),
      resolution: z.string().trim().min(1).max(4000).nullable().optional(),
    })
    .strict(),
) {}
