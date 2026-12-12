import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  CommunicationChannelsKind,
  CommunicationLogsDirection,
  CommunicationLogsTopic,
} from '../../common/enums/db-enums';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

/** Entitas yang boleh ditautkan ke catatan komunikasi. Semuanya harus milik klien yang sama dengan catatannya. */
export const COMMUNICATION_ENTITY_TYPES = [
  'projects',
  'purchase_orders',
  'complaints',
  'deliveries',
] as const;

export class ListCommunicationsDto extends createZodDto(
  paginationSchema.extend({
    clientId: idString.optional(),
    contactId: idString.optional(),
    channel: z.enum(CommunicationChannelsKind).optional(),
    direction: z.enum(CommunicationLogsDirection).optional(),
    topic: z.enum(CommunicationLogsTopic).optional(),
    entityType: z.enum(COMMUNICATION_ENTITY_TYPES).optional(),
    entityId: idString.optional(),
    /** `1` = hanya yang sudah punya tindak lanjut, `0` = belum. */
    hasFollowUp: z.enum(['0', '1']).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    q: z.string().trim().max(200).optional(),
  }),
) {}

/**
 * Catatan komunikasi manual (FR-CM-01). `userId` (pencatat), `followUpTaskId`, dan status kirim tidak diterima dari
 * klien: pencatat diambil dari sesi, tindak lanjut lewat aksi tersendiri.
 */
export class CreateCommunicationDto extends createZodDto(
  z
    .object({
      clientId: idString,
      contactId: idString.optional(),
      channel: z.enum(CommunicationChannelsKind),
      direction: z.enum(CommunicationLogsDirection),
      topic: z.enum(CommunicationLogsTopic).default('umum'),
      /** Waktu komunikasi terjadi (ISO 8601 dengan zona waktu), bukan waktu input. */
      occurredAt: z.iso.datetime({ offset: true }),
      subject: z.string().trim().max(300).optional(),
      summary: z.string().trim().min(1).max(8000),
      entityType: z.enum(COMMUNICATION_ENTITY_TYPES).optional(),
      entityId: idString.optional(),
      documentIds: z.array(idString).max(20).default([]),
    })
    .strict()
    .refine((v) => !!v.entityType === !!v.entityId, {
      message: 'entityType dan entityId harus diisi bersamaan.',
      path: ['entityId'],
    }),
) {}

/** Klien, kanal, arah, dan waktu tidak berubah setelah dicatat; ralat isi lewat ringkasan/subjek/topik/lampiran. */
export class UpdateCommunicationDto extends createZodDto(
  z
    .object({
      contactId: idString.nullable().optional(),
      topic: z.enum(CommunicationLogsTopic).optional(),
      subject: z.string().trim().max(300).nullable().optional(),
      summary: z.string().trim().min(1).max(8000).optional(),
      documentIds: z.array(idString).max(20).optional(),
    })
    .strict(),
) {}

/** Mengubah catatan menjadi tugas tindak lanjut dengan satu aksi. Satu catatan hanya punya satu tindak lanjut. */
export class CreateFollowUpDto extends createZodDto(
  z
    .object({
      picUserId: idString,
      title: z.string().trim().min(1).max(300).optional(),
    })
    .strict(),
) {}
