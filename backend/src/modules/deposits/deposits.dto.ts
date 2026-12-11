import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { DepositsStatus } from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export class ListDepositsDto extends createZodDto(
  paginationSchema.extend({
    status: z.enum(DepositsStatus).optional(),
    masterPoId: idString.optional(),
    clientId: idString.optional(),
    /** Hanya Deposit siap kembali yang sudah lewat batas 7 HK (DL-04). */
    refundOverdue: bool,
  }),
) {}

/** Tanggal komitmen selesai dicatat orang (Mgr Ops), bukan diambil dari waktu input (BR-05). */
export class SetCommitmentDto extends createZodDto(
  z.object({ completedDate: date }).strict(),
) {}

/** Bukti transfer pengembalian. Nilai selalu sebesar Deposit; selisih/potongan lewat jalur penyelesaian lain. */
export class RecordTransferDto extends createZodDto(
  z.object({ txnDate: date, proofDocId: idString }).strict(),
) {}
