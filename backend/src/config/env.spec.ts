import { validateEnv } from './env';

describe('validateEnv', () => {
  it('memakai default untuk nilai opsional', () => {
    const env = validateEnv({ DATABASE_URL: 'postgresql://x' });
    expect(env.PORT).toBe(3000);
    expect(env.APP_TIMEZONE).toBe('Asia/Jakarta');
    expect(env.REDIS_URL).toBe('redis://localhost:6379');
  });

  it('menolak bila DATABASE_URL tidak ada', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('menolak nilai enum yang salah', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: 'x', NODE_ENV: 'staging' }),
    ).toThrow(/NODE_ENV/);
  });

  it('menganggap string kosong sebagai tidak diisi', () => {
    const env = validateEnv({
      DATABASE_URL: 'x',
      S3_BUCKET: '',
      WA_PROVIDER: '',
    });
    expect(env.S3_BUCKET).toBeUndefined();
    expect(env.WA_PROVIDER).toBeUndefined();
  });
});
