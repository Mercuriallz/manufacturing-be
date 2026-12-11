import { z } from 'zod';

const optionalString = z.string().optional();

/**
 * Validasi environment (BE spec §17). Variabel untuk fitur yang belum dibangun
 * (S3, SMTP, WhatsApp, VAPID, Sentry) opsional dulu; jadikan wajib saat modulnya dikerjakan.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  APP_TIMEZONE: z.string().default('Asia/Jakarta'),
  /** Alamat publik aplikasi web; dipakai pada QR verifikasi tanda tangan. */
  APP_PUBLIC_URL: z.string().default('http://localhost:3002'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  SESSION_SECRET: optionalString,
  TOTP_ISSUER: optionalString,

  S3_ENDPOINT: optionalString,
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY: optionalString,
  S3_SECRET_KEY: optionalString,
  S3_REGION: optionalString,
  /** Folder penyimpanan berkas bila S3/MinIO tidak dikonfigurasi (default ./storage). */
  STORAGE_LOCAL_DIR: optionalString,

  SMTP_HOST: optionalString,
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  MAIL_FROM: optionalString,

  WA_PROVIDER: z.enum(['cloud_api', 'bsp']).optional(),
  WA_TOKEN: optionalString,
  WA_PHONE_ID: optionalString,
  WA_WEBHOOK_SECRET: optionalString,

  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  GOTENBERG_URL: optionalString,
  SENTRY_DSN: optionalString,
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  // string kosong (mis. "S3_BUCKET=" di .env.example) dianggap tidak diisi
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v !== ''),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Konfigurasi environment tidak valid: ${detail}`);
  }
  return result.data;
}
