import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { MODEL_TABLES } from '../../common/authz/model-tables';
import { paginationSchema } from '../../common/pagination/pagination';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // spec §12
export const ALLOWED_MIME = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
] as const;

export const DOC_CATEGORIES = [
  'klien',
  'produk',
  'kerja_sama',
  'keuangan',
  'operasional',
] as const;
export const ACCESS_LEVELS = ['internal', 'legal_confidential'] as const;

const idString = z.string().regex(/^\d+$/, 'harus berupa angka');
const entityTables = new Set(Object.values(MODEL_TABLES));
const linkSchema = z.object({
  entityType: z
    .string()
    .refine(
      (v) => entityTables.has(v),
      'entityType harus nama tabel yang dikenal',
    ),
  entityId: idString,
});

export class UploadUrlDto extends createZodDto(
  z.object({
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.enum(ALLOWED_MIME, { message: 'Tipe berkas tidak diizinkan' }),
    size: z
      .number()
      .int()
      .positive()
      .max(MAX_UPLOAD_BYTES, 'Ukuran berkas maksimal 25 MB'),
  }),
) {}

const fileFields = {
  storagePath: z.string().min(1).max(500),
  mimeType: z.enum(ALLOWED_MIME, { message: 'Tipe berkas tidak diizinkan' }),
  notes: z.string().max(2000).optional(),
};

export class CreateDocumentDto extends createZodDto(
  z.object({
    ...fileFields,
    name: z.string().trim().min(1).max(200),
    docType: z.string().trim().min(1).max(100),
    docCategory: z.enum(DOC_CATEGORIES),
    docNumber: z.string().trim().max(100).optional(),
    docDate: z.iso.date().optional(),
    issuer: z.string().trim().max(200).optional(),
    accessLevel: z.enum(ACCESS_LEVELS).default('internal'),
    links: z.array(linkSchema).max(20).default([]),
  }),
) {}

export class CreateVersionDto extends createZodDto(z.object(fileFields)) {}
export class CreateLinkDto extends createZodDto(linkSchema) {}

export class ListDocumentsDto extends createZodDto(
  paginationSchema.extend({
    entityType: z.string().optional(),
    entityId: idString.optional(),
    docCategory: z.enum(DOC_CATEGORIES).optional(),
    // 8 kriteria pencarian BRD §29 (nama klien, nama produk, nomor perjanjian, nomor PO, nomor Batch, jenis,
    // tanggal, status). `q` tetap mencari nama/nomor/jenis dokumen.
    clientName: z.string().trim().max(200).optional(),
    productName: z.string().trim().max(200).optional(),
    agreementNo: z.string().trim().max(100).optional(),
    poNo: z.string().trim().max(100).optional(),
    batchNo: z.string().trim().max(100).optional(),
    docType: z.string().trim().max(100).optional(),
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
    status: z.enum(['draft', 'aktif', 'diganti', 'kedaluwarsa']).optional(),
  }),
) {}
