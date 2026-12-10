import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const text = (max: number) => z.string().trim().max(max);
const projectFields = {
  name: text(200).min(1),
  startDate: z.iso.date().optional(),
  picCsId: idString.optional(),
  picLegalId: idString.optional(),
  picOpsId: idString.optional(),
  notes: text(2000).optional(),
};

/** `intakeStatus` dan `status` hanya berubah lewat transisi (aturan emas #2). */
export class CreateProjectDto extends createZodDto(
  z.object({
    clientId: idString,
    ...projectFields,
    productIds: z.array(idString).max(100).default([]),
  }),
) {}
export class UpdateProjectDto extends createZodDto(
  z.object(projectFields).partial().strict(),
) {}
export class AddProjectProductDto extends createZodDto(
  z.object({ productId: idString }),
) {}
export class ListProjectsDto extends createZodDto(
  paginationSchema.extend({
    clientId: idString.optional(),
    intakeStatus: z
      .enum([
        'lead_baru',
        'pemeriksaan',
        'menunggu_dok',
        'siap',
        'tidak_lanjut',
      ])
      .optional(),
  }),
) {}
