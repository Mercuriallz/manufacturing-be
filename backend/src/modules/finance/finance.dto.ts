import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';

export const INVOICE_TYPES = [
  'deposit',
  'uang_muka',
  'pelunasan',
  'bpom',
  'stabilitas',
  'desain',
  'kirim',
  'reimburse',
] as const;
export const REQUEST_STATUSES = [
  'diajukan',
  'diperiksa',
  'dikembalikan',
  'diterbitkan',
] as const;
export const INVOICE_STATUSES = [
  'terbit',
  'menunggu',
  'sebagian',
  'lunas',
  'batal',
] as const;
export const PAYMENT_STATUSES = [
  'menunggu_verifikasi',
  'terverifikasi',
  'ditolak',
] as const;

/** Uang selalu string desimal (aturan emas #9). */
const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'format uang tidak valid')
  .refine((v) => Number(v) > 0, 'nilai harus lebih dari 0');
const date = z.iso.date();
const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

/** `status`, `invoiceNo`, `paidAmount`, `outstanding` tidak diterima dari klien. */
export class CreateInvoiceRequestDto extends createZodDto(
  z.object({
    poId: idString,
    invoiceType: z.enum(INVOICE_TYPES),
    amount: money,
    billingBasis: z.string().trim().max(2000).optional(),
  }),
) {}

export class UpdateInvoiceRequestDto extends createZodDto(
  z
    .object({
      invoiceType: z.enum(INVOICE_TYPES),
      amount: money,
      billingBasis: z.string().trim().max(2000),
    })
    .partial()
    .strict(),
) {}

export class ListInvoiceRequestsDto extends createZodDto(
  paginationSchema.extend({
    poId: idString.optional(),
    status: z.enum(REQUEST_STATUSES).optional(),
    invoiceType: z.enum(INVOICE_TYPES).optional(),
  }),
) {}

/** Nilai invoice berasal dari permintaan, bukan dari input. */
export class CreateInvoiceDto extends createZodDto(
  z.object({
    invoiceRequestId: idString,
    issueDate: date.optional(),
    dueDate: date,
    billingBasis: z.string().trim().max(2000).optional(),
  }),
) {}

export class ListInvoicesDto extends createZodDto(
  paginationSchema.extend({
    poId: idString.optional(),
    clientId: idString.optional(),
    status: z.enum(INVOICE_STATUSES).optional(),
    invoiceType: z.enum(INVOICE_TYPES).optional(),
    overdue: bool,
  }),
) {}

export class CreatePaymentDto extends createZodDto(
  z.object({
    invoiceId: idString,
    amount: money,
    paymentDate: date,
    proofDocId: idString.optional(),
  }),
) {}

export class UpdatePaymentDto extends createZodDto(
  z.object({ proofDocId: idString }).strict(),
) {}

export class ListPaymentsDto extends createZodDto(
  paginationSchema.extend({
    invoiceId: idString.optional(),
    status: z.enum(PAYMENT_STATUSES).optional(),
  }),
) {}
