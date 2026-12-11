import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

const date = z.iso.date();

/**
 * `status`, `productId` (setelah dibuat), dan `activeBpomId` tidak diterima untuk diubah: status lewat transisi (aturan emas #2).
 * Tiga tanggal disimpan terpisah (FR-BP-02): pengajuan, pemberitahuan (dasar deadline), terbit (pada dokumen).
 */
export class CreateBpomDto extends createZodDto(
  z.object({
    productId: idString,
    picUserId: idString.optional(),
    bpomPoId: idString.optional(),
  }),
) {}

export class UpdateBpomDto extends createZodDto(
  z
    .object({
      notificationNo: z.string().trim().min(1).max(100).nullable(),
      submittedDate: date.nullable(),
      noticeDate: date.nullable(),
      issuedDate: date.nullable(),
      expiryDate: date.nullable(),
      picUserId: idString,
      bpomPoId: idString.nullable(),
    })
    .partial()
    .strict(),
) {}

export class ListBpomDto extends createZodDto(
  paginationSchema.extend({
    productId: idString.optional(),
    clientId: idString.optional(),
    status: z
      .enum([
        'persiapan',
        'siap',
        'diajukan',
        'perbaikan',
        'menunggu_dok',
        'terbit',
        'tidak_lanjut',
        'khusus',
      ])
      .optional(),
    picUserId: idString.optional(),
    /** `true` = hanya pengajuan aktif milik produk (`products.active_bpom_id`). */
    active: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    /** `true` = hanya yang masih berjalan (belum terbit/tidak dilanjutkan). */
    open: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  }),
) {}
