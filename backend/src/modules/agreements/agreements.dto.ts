import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();
const dateOrder = (v: { startDate?: string; endDate?: string }) =>
  !v.startDate || !v.endDate || v.endDate >= v.startDate;
const ORDER_MSG = {
  message: 'Tanggal berakhir tidak boleh sebelum tanggal mulai',
  path: ['endDate'],
};

const fields = {
  agreementNo: z.string().trim().min(1).max(100),
  startDate: date.optional(),
  endDate: date.optional(),
  signedDate: date.optional(),
  specialTerms: z.string().trim().max(5000).optional(),
};

/** `signStatus` tidak diterima dari klien: berubah lewat transisi. */
export class CreateAgreementDto extends createZodDto(
  z.object({ projectId: idString, ...fields }).refine(dateOrder, ORDER_MSG),
) {}
export class UpdateAgreementDto extends createZodDto(
  z.object(fields).partial().strict().refine(dateOrder, ORDER_MSG),
) {}
export class ListAgreementsDto extends createZodDto(
  paginationSchema.extend({
    projectId: idString.optional(),
    clientId: idString.optional(),
    signStatus: z
      .enum(['draft', 'review', 'menunggu_ttd', 'ditandatangani'])
      .optional(),
    expiringWithinDays: z.coerce.number().int().min(1).max(3650).optional(),
  }),
) {}

export class CreateClauseDto extends createZodDto(
  z.object({
    articleRef: z.string().trim().max(100).optional(),
    obligationType: z.string().trim().max(100).optional(),
    deadlineRuleId: idString.optional(),
    daysOverride: z.number().int().positive().max(3650).optional(),
    unitOverride: z.enum(['HK', 'HKal', 'bulan']).default('HK'),
    clauseText: z.string().trim().max(5000).optional(),
  }),
) {}

/** Addendum: mencatat perubahan; dokumennya (opsional) harus dokumen aktif yang tertaut ke perjanjian ini. */
export class CreateAmendmentDto extends createZodDto(
  z.object({
    effectiveDate: date.optional(),
    summary: z.string().trim().min(1).max(5000),
    documentId: idString.optional(),
  }),
) {}
