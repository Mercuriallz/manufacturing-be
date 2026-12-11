import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

/** Entitas yang sudah memakai approval. Bertambah per modul (PO, rekonsiliasi, refund, Deposit, dst.). */
export const APPROVAL_ENTITY_TYPES = ['agreements', 'purchase_orders'] as const;

export class ListApprovalsDto extends createZodDto(
  paginationSchema.extend({
    /** actionable = menunggu keputusan saya · open = semua yang menunggu · decided = sudah diputuskan · all */
    scope: z
      .enum(['actionable', 'open', 'decided', 'all'])
      .default('actionable'),
    entityType: z.enum(APPROVAL_ENTITY_TYPES).optional(),
    entityId: idString.optional(),
  }),
) {}
