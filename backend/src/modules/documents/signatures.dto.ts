import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Maksimal ±200 KB setelah dekode; PNG saja (kanvas tanda tangan menghasilkan PNG transparan). */
export const MAX_SIGNATURE_BYTES = 200 * 1024;
export const pngDataUrl = z
  .string()
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'harus data URL PNG')
  .max(Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 64, 'gambar terlalu besar');

export class SaveSignatureDto extends createZodDto(
  z.object({ imagePng: pngDataUrl }).strict(),
) {}

/** `imagePng` kosong = pakai tanda tangan tersimpan. Identitas penanda tangan selalu dari sesi, bukan input. */
export class SignDocumentDto extends createZodDto(
  z
    .object({
      imagePng: pngDataUrl.optional(),
      reason: z.string().trim().max(300).optional(),
    })
    .strict(),
) {}
