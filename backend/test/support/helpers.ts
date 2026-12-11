import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/common/prisma/prisma.service';

export async function createApp(
  extra: {
    controllers?: any[];
    providers?: any[];
    overrides?: [any, unknown][];
  } = {},
): Promise<INestApplication> {
  let builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: extra.controllers ?? [],
    providers: extra.providers ?? [],
  });
  for (const [token, value] of extra.overrides ?? [])
    builder = builder.overrideProvider(token).useValue(value);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  await app.init();
  return app;
}

export const http = (app: INestApplication) =>
  request(app.getHttpServer() as Server);

let seq = 0;
export const uniq = (p: string) => `${p}${Date.now().toString(36)}${seq++}`;

export async function createUser(
  app: INestApplication,
  opts: {
    role?: string;
    password?: string;
    email?: string;
    isActive?: boolean;
  } = {},
) {
  const prisma = app.get(PrismaService);
  const email = opts.email ?? `${uniq('u')}@test.local`;
  const password = opts.password ?? 'Passw0rd!test';
  const user = await prisma.raw.user.create({
    data: {
      email,
      name: `User ${email}`,
      userKind: 'pelaksana',
      isActive: opts.isActive ?? true,
      passwordHash: await argon2.hash(password, {
        memoryCost: 1024,
        timeCost: 2,
        parallelism: 1,
      }),
    },
  });
  if (opts.role) {
    const role = await prisma.raw.role.findUniqueOrThrow({
      where: { code: opts.role },
    });
    await prisma.raw.userRole.create({
      data: { userId: user.id, roleId: role.id },
    });
  }
  return { user, email, password };
}

export interface Session {
  cookie: string;
  csrf: string;
}

export async function login(
  app: INestApplication,
  email: string,
  password: string,
): Promise<Session> {
  const res = await http(app)
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  const cookies = (res.headers['set-cookie'] as unknown as string[]).map(
    (c) => c.split(';')[0],
  );
  const csrf = cookies.find((c) => c.startsWith('csrf='))!.slice(5);
  return { cookie: cookies.join('; '), csrf };
}

/** Request ber-sesi: cookie + x-csrf-token otomatis. */
export const as = (app: INestApplication, s: Session) => ({
  get: (url: string) => http(app).get(url).set('Cookie', s.cookie),
  post: (url: string) =>
    http(app).post(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrf),
  patch: (url: string) =>
    http(app).patch(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrf),
  put: (url: string) =>
    http(app).put(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrf),
  delete: (url: string) =>
    http(app).delete(url).set('Cookie', s.cookie).set('x-csrf-token', s.csrf),
});

export async function loginAs(app: INestApplication, role: string) {
  const { email, password, user } = await createUser(app, { role });
  return { session: await login(app, email, password), user };
}

/**
 * Daftar "perlu perhatian" dashboard menampilkan yang TERLAMA lebih dulu (maksimum beberapa item), jadi sisa data suite
 * lain bisa mendorong data baru keluar dari daftar. Test yang memeriksa isi daftar itu memanggil ini dulu supaya
 * perjanjian yang tertinggal dari suite sebelumnya tidak ikut terhitung.
 */
export async function settleLeftoverAgreements(app: INestApplication) {
  const { agreement } = app.get(PrismaService).raw;
  await agreement.updateMany({
    where: { signStatus: { in: ['draft', 'review', 'menunggu_ttd'] } },
    data: { signStatus: 'ditandatangani' },
  });
  // daftar "segera berakhir" juga terlama-dulu; kosongkan tanggal berakhir sisa suite lain
  await agreement.updateMany({
    where: { endDate: { not: null } },
    data: { endDate: null },
  });
}
