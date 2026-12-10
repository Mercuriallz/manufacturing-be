import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const HOLIDAY_TYPES = [
  'libur_nasional',
  'cuti_bersama',
  'libur_perusahaan',
] as const;
const fields = {
  holidayDate: z.iso.date(),
  name: z.string().trim().min(1).max(200),
  type: z.enum(HOLIDAY_TYPES),
};
export class CreateHolidayDto extends createZodDto(z.object(fields)) {}
export class UpdateHolidayDto extends createZodDto(
  z.object(fields).partial().strict(),
) {}
export class ListHolidaysDto extends createZodDto(
  z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() }),
) {}
