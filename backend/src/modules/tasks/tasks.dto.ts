import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

/** Entitas yang dapat menjadi induk task pada L6. Daftar bertambah seiring modul domain lain selesai. */
export const TASK_ENTITY_TYPES = [
  'clients',
  'products',
  'projects',
  'bpom_notifications',
] as const;

/**
 * `status`, `isOverdue`, `completedAt`, dan `deadlineId` tidak diterima dari klien: status lewat transisi, "terlambat"
 * dihitung sistem (BR-02), deadline dibuat Deadline Engine dari tanggal peristiwa (BR-05).
 * PIC wajib (FR-TK-01: task tanpa PIC tidak bisa disimpan).
 */
export class CreateTaskDto extends createZodDto(
  z.object({
    entityType: z.enum(TASK_ENTITY_TYPES),
    entityId: idString,
    title: z.string().trim().min(1).max(300),
    activityCode: z.string().trim().max(100).optional(),
    picUserId: idString,
    startDate: z.iso.date().optional(),
    evidenceRequired: z.boolean().default(true),
  }),
) {}

export class UpdateTaskDto extends createZodDto(
  z
    .object({
      title: z.string().trim().min(1).max(300),
      activityCode: z.string().trim().max(100),
      startDate: z.iso.date(),
    })
    .partial()
    .strict(),
) {}

export class AssignTaskDto extends createZodDto(
  z.object({ assigneeId: idString, note: z.string().max(500).optional() }),
) {}

export class ListTasksDto extends createZodDto(
  paginationSchema.extend({
    entityType: z.enum(TASK_ENTITY_TYPES).optional(),
    entityId: idString.optional(),
    picUserId: idString.optional(),
    status: z
      .enum([
        'belum',
        'proses',
        'menunggu_klien',
        'menunggu_internal',
        'revisi',
        'selesai',
        'batal',
      ])
      .optional(),
    overdue: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    /** Task terlambat/menunggu yang belum punya penyebab (FR-TK-03). */
    needsDelayReason: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  }),
) {}

export class SetDelayReasonDto extends createZodDto(
  z.object({
    delayReasonId: idString.nullable(),
    note: z.string().trim().max(1000).optional(),
  }),
) {}
