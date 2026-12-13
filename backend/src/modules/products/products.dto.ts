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
  /** Kemasan dari master persediaan (diunggah Ops); null melepas pilihan. */
  packagingItemId: idString.nullable().optional(),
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

const SAMPLE_RESULTS = ['revisi', 'disetujui', 'ditolak'] as const;
/** Tanggapan klien atas iterasi sampel. `disetujui` wajib menyertakan Berita Acara (dokumen yang tertaut ke produk). */
export class SampleResponseDto extends createZodDto(
  z.object({
    result: z.enum(SAMPLE_RESULTS),
    clientResponseDate: z.iso.date(),
    revisionNotes: z.string().trim().max(2000).optional(),
    approvalDocId: idString.optional(),
  }),
) {}

export class ListPackagingOptionsDto extends createZodDto(
  z.object({ clientId: idString.optional() }),
) {}
