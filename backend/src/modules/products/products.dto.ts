import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const text = (max: number) => z.string().trim().max(max);
const productFields = {
  name: text(200).min(1),
  category: text(100).optional(),
  specification: text(2000).optional(),
  formulaRef: text(200).optional(),
  shelfLifeMonths: z.number().int().positive().max(120).optional(),
};

/** `sampleStatus` tidak diterima dari klien: hanya lewat transisi (aturan emas #2). */
export class CreateProductDto extends createZodDto(
  z.object({ clientId: idString, ...productFields }),
) {}
export class UpdateProductDto extends createZodDto(
  z.object(productFields).partial().strict(),
) {}
export class ListProductsDto extends createZodDto(
  paginationSchema.extend({
    clientId: idString.optional(),
    sampleStatus: z
      .enum([
        'belum',
        'pengembangan',
        'siap',
        'menunggu',
        'revisi',
        'disetujui',
        'batal',
      ])
      .optional(),
  }),
) {}
