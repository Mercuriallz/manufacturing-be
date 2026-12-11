import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ProductionRecordsStatus } from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();

export class ListProductionRecordsDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(ProductionRecordsStatus).optional(),
    poId: idString.optional(),
    productId: idString.optional(),
    clientId: idString.optional(),
  }),
) {}

/** Satu item PO, atau semua item PO yang belum punya catatan. `status`, `readiness`, `readyAt` tidak diterima. */
export class CreateProductionRecordDto extends createZodDto(
  z
    .object({ poItemId: idString.optional(), poId: idString.optional() })
    .strict()
    .refine((v) => !!v.poItemId !== !!v.poId, {
      message: 'Isi salah satu: poItemId atau poId.',
    }),
) {}

/** Tanggal terpenuhi dicatat orang (tanggal peristiwa, BR-05); bukti wajib bila prasyarat mewajibkannya. */
export class SetReadinessDto extends createZodDto(
  z
    .object({
      met: z.boolean(),
      metDate: date.optional(),
      evidenceDocId: idString.optional(),
    })
    .strict(),
) {}
