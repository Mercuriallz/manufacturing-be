import { INestApplication } from '@nestjs/common';
import { unpackRules } from '@casl/ability/extra';
import { createMongoAbility } from '@casl/ability';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  as,
  createApp,
  createUser,
  http,
  login,
  loginAs,
} from './support/helpers';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createApp();
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  it('login sukses: cookie sid httpOnly + csrf, lalu /me memuat user, peran, dan ability', async () => {
    const { email, password } = await createUser(app, { role: 'CS' });
    const res = await http(app)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    expect(cookies.find((c) => c.startsWith('sid='))).toMatch(/HttpOnly/i);
    expect(cookies.find((c) => c.startsWith('sid='))).toMatch(/SameSite=Lax/i);
    expect(cookies.find((c) => c.startsWith('csrf='))).not.toMatch(/HttpOnly/i);

    const session = await login(app, email, password);
    const me = await as(app, session).get('/api/v1/me').expect(200);
    expect(me.body.user.email).toBe(email);
    expect(me.body.user.roles).toEqual(['CS']);
    expect(typeof me.body.user.id).toBe('string'); // bigint → string

    const ability = createMongoAbility(unpackRules(me.body.abilities) as never);
    expect(ability.can('read', 'Client')).toBe(true);
    expect(ability.can('update', 'Client')).toBe(true);
    expect(ability.can('verify', 'PurchaseOrder')).toBe(false); // BR-20: CS tidak punya verify PO
    expect(ability.can('approve', 'Invoice')).toBe(false);
  });

  it('tanpa sesi → 401 dengan format error standar + requestId', async () => {
    const res = await http(app).get('/api/v1/me').expect(401);
    expect(res.body).toMatchObject({
      error: 'UNAUTHENTICATED',
      message: expect.any(String),
    });
    expect(res.body.requestId).toBeTruthy();
  });

  it('kata sandi salah dan akun tidak ada → 401 dengan pesan yang sama', async () => {
    const { email } = await createUser(app, { role: 'CS' });
    const a = await http(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'salah' })
      .expect(401);
    const b = await http(app)
      .post('/api/v1/auth/login')
      .send({ email: 'tidak.ada@test.local', password: 'salah' })
      .expect(401);
    expect(a.body.message).toBe(b.body.message);
  });

  it('akun nonaktif tidak bisa login', async () => {
    const { email, password } = await createUser(app, {
      role: 'CS',
      isActive: false,
    });
    await http(app)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(401);
  });

  it('lockout sementara setelah 5 kali gagal, walau kata sandi benar', async () => {
    const { email, password } = await createUser(app, { role: 'CS' });
    for (let i = 0; i < 5; i++)
      await http(app)
        .post('/api/v1/auth/login')
        .send({ email, password: 'salah' })
        .expect(401);
    const res = await http(app)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(429);
    expect(res.body.message).toMatch(/dikunci/);
  });

  it('akun dengan 2FA aktif ditolak (gagal tertutup, TOTP belum ada)', async () => {
    const { email, password, user } = await createUser(app, { role: 'DIR' });
    await prisma.raw.user.update({
      where: { id: user.id },
      data: { totpEnabled: true },
    });
    await http(app)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(501);
  });

  it('validasi body login → 400 VALIDATION_ERROR dengan details', async () => {
    const res = await http(app)
      .post('/api/v1/auth/login')
      .send({ email: 'bukan-email' })
      .expect(400);
    expect(res.body.error).toBe('VALIDATION_ERROR');
    expect(
      res.body.details.map((d: { path: string }) => d.path).sort(),
    ).toEqual(['email', 'password']);
  });

  it('CSRF: request tulis tanpa x-csrf-token → 403; dengan token → berhasil; setelah logout sesi mati', async () => {
    const { session } = await loginAs(app, 'CS');
    await http(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', session.cookie)
      .expect(403);
    await http(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', session.cookie)
      .set('x-csrf-token', 'palsu')
      .expect(403);
    await as(app, session).post('/api/v1/auth/logout').expect(204);
    await as(app, session).get('/api/v1/me').expect(401);
  });

  it('idle timeout: sesi yang diam melewati batas dicabut', async () => {
    const { session, user } = await loginAs(app, 'CS');
    await as(app, session).get('/api/v1/me').expect(200);
    await prisma.raw.session.updateMany({
      where: { userId: user.id },
      data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) },
    });
    await as(app, session).get('/api/v1/me').expect(401);
  });

  it('batas absolut: sesi kedaluwarsa ditolak', async () => {
    const { session, user } = await loginAs(app, 'CS');
    await prisma.raw.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await as(app, session).get('/api/v1/me').expect(401);
  });

  it('token sesi tidak disimpan mentah di DB', async () => {
    const { session, user } = await loginAs(app, 'CS');
    const token = session.cookie.split(';')[0].slice(4);
    const row = await prisma.raw.session.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
