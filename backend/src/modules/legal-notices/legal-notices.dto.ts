import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  LegalNoticesNoticeType,
  LegalNoticesStatus,
} from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

export class ListLegalNoticesDto extends createZodDto(
  paginationSchema.extend({
    agreementId: idString.optional(),
    noticeType: z.enum(LegalNoticesNoticeType).optional(),
    status: z.enum(LegalNoticesStatus).optional(),
    /** `1` = hanya yang belum selesai/batal. */
    open: z.enum(['0', '1']).optional(),
  }),
) {}

/** `status`, deadline, dan tanggal efektif turunan tidak diterima dari klien. Tanggal peristiwa diisi setelah surat disetujui. */
export class CreateLegalNoticeDto extends createZodDto(
  z
    .object({
      agreementId: idString,
      noticeType: z.enum(LegalNoticesNoticeType),
      description: z.string().trim().min(1).max(4000),
    })
    .strict(),
) {}

export class UpdateLegalNoticeDto extends createZodDto(
  z
    .object({
      description: z.string().trim().min(1).max(4000).optional(),
      /** Teguran diterima / Force Majeure terjadi / pemberitahuan pengakhiran dikirim. */
      eventDate: z.iso.date().nullable().optional(),
      /** Khusus pengakhiran; kosong = dihitung sistem dari tanggal pemberitahuan + masa pemberitahuan. */
      effectiveDate: z.iso.date().nullable().optional(),
      /** Khusus pengakhiran: tanggal inventarisasi produk dan kemasan. */
      inventoryDate: z.iso.date().nullable().optional(),
      resolution: z.string().trim().min(1).max(4000).nullable().optional(),
    })
    .strict(),
) {}
