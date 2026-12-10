import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { idString } from '../../common/http/ids';
import { paginationSchema } from '../../common/pagination/pagination';
import { ACTION_MAP, MODULE_SUBJECTS } from '../../common/authz/modules';

export const ROLE_CODES = [
  'DIR',
  'CS',
  'LEGAL',
  'OPS',
  'PIC_TEKNIS',
  'FINANCE',
] as const;
const roleCodes = z.array(z.enum(ROLE_CODES)).min(1).max(6);

/** Kebijakan password (FR-UA-01): minimal 10 karakter, mengandung huruf dan angka. */
export const passwordSchema = z
  .string()
  .min(10, 'Password minimal 10 karakter')
  .max(128)
  .regex(/[A-Za-z]/, 'Password harus mengandung huruf')
  .regex(/\d/, 'Password harus mengandung angka');

export class CreateUserDto extends createZodDto(
  z.object({
    name: z.string().trim().min(1).max(200),
    email: z.email().transform((v) => v.toLowerCase()),
    phoneWa: z.string().trim().max(30).optional(),
    supervisorId: idString.optional(),
    roleCodes,
    password: passwordSchema,
  }),
) {}

export class UpdateUserDto extends createZodDto(
  z
    .object({
      name: z.string().trim().min(1).max(200),
      phoneWa: z.string().trim().max(30).nullable(),
      supervisorId: idString.nullable(),
      isActive: z.boolean(),
    })
    .partial()
    .strict(),
) {}

export class SetUserRolesDto extends createZodDto(z.object({ roleCodes })) {}

export class ListUsersDto extends createZodDto(
  paginationSchema.extend({
    role: z.enum(ROLE_CODES).optional(),
    isActive: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
  }),
) {}

const modules = Object.keys(MODULE_SUBJECTS) as [string, ...string[]];
const actions = Object.keys(ACTION_MAP) as [string, ...string[]];
export class SetPermissionsDto extends createZodDto(
  z.object({
    permissions: z
      .array(
        z.object({
          module: z.enum(modules),
          action: z.enum(actions),
          scope: z.enum(['all', 'own', 'assigned']),
        }),
      )
      .max(500),
  }),
) {}
