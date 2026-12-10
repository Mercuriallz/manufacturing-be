import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { paginationSchema } from '../../common/pagination/pagination';

export const ENTITY_TYPES = ['badan_usaha', 'perorangan'] as const;
const text = (max: number) => z.string().trim().max(max);

const contactSchema = z.object({
  name: text(200).min(1),
  position: text(100).optional(),
  phoneWa: text(30).optional(),
  email: z.email().optional(),
  isPrimary: z.boolean().default(false),
});

const clientFields = {
  legalName: text(200).min(1),
  entityType: z.enum(ENTITY_TYPES),
  brandName: text(200).optional(),
  nib: text(50).optional(),
  address: text(1000).optional(),
  phone: text(30).optional(),
  email: z.email().optional(),
};

/** Status relasi tidak diterima dari klien: berubah hanya lewat POST /clients/:id/transitions (aturan emas #2). */
export class CreateClientDto extends createZodDto(
  z.object({
    ...clientFields,
    contacts: z.array(contactSchema).max(20).default([]),
  }),
) {}
export class UpdateClientDto extends createZodDto(
  z.object(clientFields).partial().strict(),
) {}
export class CreateContactDto extends createZodDto(contactSchema) {}
export class UpdateContactDto extends createZodDto(
  contactSchema.partial().strict(),
) {}
export class ListClientsDto extends createZodDto(
  paginationSchema.extend({
    relationshipStatus: z
      .enum(['lead', 'aktif', 'nonaktif', 'diakhiri'])
      .optional(),
  }),
) {}
