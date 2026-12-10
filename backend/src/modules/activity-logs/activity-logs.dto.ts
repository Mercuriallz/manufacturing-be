import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

export class ListActivityLogsDto extends createZodDto(
  paginationSchema.extend({
    entityType: z.string().trim().max(100).optional(),
    entityId: idString.optional(),
    userId: idString.optional(),
    action: z.string().trim().max(100).optional(),
    from: z.iso.datetime({ offset: true }).optional(),
    to: z.iso.datetime({ offset: true }).optional(),
  }),
) {}

export class EntityHistoryDto extends createZodDto(
  paginationSchema.pick({ page: true, pageSize: true }),
) {}
