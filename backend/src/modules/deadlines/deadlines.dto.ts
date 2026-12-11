import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

/** Entitas yang dapat memegang deadline yang dicatat manual. Bertambah seiring modul domain selesai. */
export const DEADLINE_ENTITY_TYPES = [
  'clients',
  'products',
  'projects',
  'agreements',
] as const;

/**
 * Peristiwa yang dicatat orang (Legal/CS), bukan dipicu modul lain. Peristiwa lain (BPOM, produksi, Deposit,
 * serah terima, invoice) hanya boleh membuat deadline lewat modul pemiliknya agar tanggalnya berasal dari data nyata.
 */
export const MANUAL_BASE_EVENTS = [
  'post_termination_inventory_date',
  'termination_effective_date',
  'force_majeure_occurred_date',
  'warning_letter_received_date',
  'dispute_negotiation_start_date',
  'address_change_effective_date',
] as const;

export class CreateDeadlineDto extends createZodDto(
  z.object({
    ruleCode: z.string().trim().min(1).max(50),
    entityType: z.enum(DEADLINE_ENTITY_TYPES),
    entityId: idString,
    eventDate: z.iso.date(),
  }),
) {}

export class RescheduleDeadlineDto extends createZodDto(
  z.object({
    eventDate: z.iso.date(),
    note: z.string().trim().min(1).max(500),
  }),
) {}

export class FulfillDeadlineDto extends createZodDto(
  z.object({ note: z.string().trim().max(500).optional() }),
) {}

export class CancelDeadlineDto extends createZodDto(
  z.object({ reason: z.string().trim().min(1).max(500) }),
) {}

export class ListDeadlinesDto extends createZodDto(
  paginationSchema.extend({
    status: z
      .enum(['berjalan', 'terpenuhi', 'terlewat', 'dibatalkan'])
      .optional(),
    ruleCode: z.string().trim().max(50).optional(),
    entityType: z.string().trim().max(50).optional(),
    entityId: idString.optional(),
    dueBefore: z.iso.date().optional(),
    /** Batas bawah jatuh tempo (inklusif); bersama `dueBefore` membentuk rentang untuk kalender. */
    dueAfter: z.iso.date().optional(),
    /** `open` = berjalan + terlewat. */
    scope: z.enum(['open', 'all']).default('all'),
  }),
) {}

export class UpdateDeadlineRuleDto extends createZodDto(
  z
    .object({
      amount: z.number().int().min(0).max(3650).nullable(),
      unit: z.enum(['hari_kerja', 'hari_kalender', 'bulan']),
      isActive: z.boolean(),
    })
    .partial()
    .strict(),
) {}

export class ListNotificationsDto extends createZodDto(
  paginationSchema.extend({
    unread: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  }),
) {}
