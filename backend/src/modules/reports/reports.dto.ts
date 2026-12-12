import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { RAW_TABLES } from './reports.catalog';

export const reportFilterSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  status: z.string().trim().max(50).optional(),
  picUserId: idString.optional(),
  clientId: idString.optional(),
  party: z.enum(['klien', 'perusahaan', 'eksternal', 'belum']).optional(),
  table: z.enum(RAW_TABLES).optional(),
  view: z.enum(['lot', 'opname']).optional(),
  itemType: z
    .enum(['raw_material', 'packaging', 'packaging_client'])
    .optional(),
});
export class ReportFilterDto extends createZodDto(reportFilterSchema) {}
export class ReportPreviewDto extends createZodDto(
  reportFilterSchema.extend({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  }),
) {}
