import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/** Query daftar standar (BE spec §14): ?page=1&pageSize=25&q=… */
export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(200).optional(),
});
export class PaginationDto extends createZodDto(paginationSchema) {}

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export const skipTake = (p: { page: number; pageSize: number }) => ({
  skip: (p.page - 1) * p.pageSize,
  take: p.pageSize,
});
export const paginated = <T>(
  data: T[],
  total: number,
  p: { page: number; pageSize: number },
): Paginated<T> => ({
  data,
  meta: { page: p.page, pageSize: p.pageSize, total },
});
