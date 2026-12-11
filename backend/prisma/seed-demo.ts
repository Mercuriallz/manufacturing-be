/**
 * Data demo untuk pengembangan lokal: satu akun per peran + contoh data yang terlihat oleh tiap peran.
 *
 * Akun dibuat langsung di DB (argon2). Data dibuat lewat API supaya melewati aturan bisnis sungguhan
 * (kode otomatis, activity log, task tindak lanjut). Karena itu API harus sedang berjalan (`npm run start:dev`).
 * Idempoten: akun di-upsert; data contoh dilewati bila klien "Demo" sudah ada.
 *
 * Pakai: npm run db:seed:demo      (DEMO_PASSWORD dan API_URL opsional)
 * TIDAK boleh dijalankan di production.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client';

if (process.env.NODE_ENV === 'production') {
  console.error('Data demo tidak boleh dijalankan di production.');
  process.exit(1);
}

const API = `${process.env.API_URL ?? 'http://localhost:3000'}/api/v1`;
const PASSWORD = process.env.DEMO_PASSWORD ?? 'DemoPass12345';
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const ACCOUNTS = [
  {
    role: 'DIR',
    email: 'direktur@demo.local',
    name: 'Demo Direktur',
    kind: 'pengawasan',
  },
  {
    role: 'CS',
    email: 'cs@demo.local',
    name: 'Demo Customer Service',
    kind: 'pengawasan',
  },
  {
    role: 'LEGAL',
    email: 'legal@demo.local',
    name: 'Demo Legal',
    kind: 'pengawasan',
  },
  {
    role: 'OPS',
    email: 'ops@demo.local',
    name: 'Demo Manager Operasional',
    kind: 'pengawasan',
  },
  {
    role: 'PIC_TEKNIS',
    email: 'pic@demo.local',
    name: 'Demo PIC Teknis',
    kind: 'pelaksana',
  },
  {
    role: 'FINANCE',
    email: 'finance@demo.local',
    name: 'Demo Finance',
    kind: 'pelaksana',
  },
] as const;
type RoleCode = (typeof ACCOUNTS)[number]['role'];

async function ensureAccounts(): Promise<Record<RoleCode, string>> {
  const ids = {} as Record<RoleCode, string>;
  const passwordHash = await argon2.hash(PASSWORD);
  for (const a of ACCOUNTS) {
    const role = await prisma.role.findFirstOrThrow({
      where: { code: a.role },
    });
    const user = await prisma.user.upsert({
      where: { email: a.email },
      update: { passwordHash, isActive: true, deletedAt: null },
      create: {
        email: a.email,
        name: a.name,
        userKind: a.kind,
        passwordHash,
        isActive: true,
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: { deletedAt: null },
      create: { userId: user.id, roleId: role.id },
    });
    ids[a.role] = String(user.id);
  }
  return ids;
}

class Session {
  private cookies = new Map<string, string>();
  constructor(readonly role: RoleCode) {}

  private store(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      this.cookies.set(kv.slice(0, i), kv.slice(i + 1));
    }
  }

  async login(email: string) {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    if (!res.ok)
      throw new Error(
        `Login ${email} gagal (${res.status}): ${await res.text()}`,
      );
    this.store(res);
  }

  async call<T = any>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': this.cookies.get('csrf') ?? '',
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok)
      throw new Error(
        `${this.role} ${method} ${path} -> ${res.status}: ${text}`,
      );
    return (text ? JSON.parse(text) : undefined) as T;
  }
  get = <T = any>(p: string) => this.call<T>('GET', p);
  post = <T = any>(p: string, b?: unknown) => this.call<T>('POST', p, b);
}

const dayOffset = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return d.toISOString().slice(0, 10);
};

async function seedData(ids: Record<RoleCode, string>) {
  const s = {} as Record<RoleCode, Session>;
  const account = (r: RoleCode) => ACCOUNTS.find((a) => a.role === r)!.email;
  // Login dibatasi 10x/menit: periksa dulu dengan satu sesi, login peran lain hanya bila data memang akan dibuat.
  s.CS = new Session('CS');
  await s.CS.login(account('CS'));
  const existing = await s.CS.get<{ data: unknown[] }>('/clients?q=Demo');
  if (existing.data.length) {
    console.log('Data contoh sudah ada (klien "Demo" ditemukan); dilewati.');
    return;
  }
  for (const a of ACCOUNTS.filter((x) => x.role !== 'CS')) {
    s[a.role] = new Session(a.role);
    await s[a.role].login(a.email);
  }

  // CS: klien + kontak + produk
  const clientA = await s.CS.post('/clients', {
    legalName: 'PT Demo Cantik Abadi',
    entityType: 'badan_usaha',
    brandName: 'Cantik Abadi',
    nib: '1234567890123',
    address: 'Jl. Melati No. 10, Jakarta Selatan',
    phone: '021-5550101',
    email: 'kontak@cantikabadi.demo',
    contacts: [
      {
        name: 'Rina Wijaya',
        position: 'Brand Manager',
        phoneWa: '081200000001',
        email: 'rina@cantikabadi.demo',
        isPrimary: true,
      },
      { name: 'Dodi Pratama', position: 'Purchasing', phoneWa: '081200000002' },
    ],
  });
  const clientB = await s.CS.post('/clients', {
    legalName: 'PT Demo Glow Nusantara',
    entityType: 'badan_usaha',
    brandName: 'Glow Nusa',
    address: 'Jl. Anggrek No. 5, Bandung',
    email: 'halo@glownusa.demo',
    contacts: [
      {
        name: 'Sari Dewi',
        position: 'Founder',
        phoneWa: '081200000003',
        isPrimary: true,
      },
    ],
  });
  const clientC = await s.CS.post('/clients', {
    legalName: 'CV Demo Herbal Sehat',
    entityType: 'badan_usaha',
    brandName: 'Herbal Sehat',
  });
  await s.CS.post(`/clients/${clientA.id}/transitions`, { action: 'activate' });
  await s.CS.post(`/clients/${clientB.id}/transitions`, { action: 'activate' });

  const serum = await s.CS.post('/products', {
    clientId: clientA.id,
    name: 'Serum Vitamin C 20ml',
    category: 'Serum',
    shelfLifeMonths: 24,
  });
  const cream = await s.CS.post('/products', {
    clientId: clientA.id,
    name: 'Krim Malam Ceramide',
    category: 'Krim',
    shelfLifeMonths: 30,
  });
  const soap = await s.CS.post('/products', {
    clientId: clientB.id,
    name: 'Sabun Wajah Herbal',
    category: 'Sabun',
    shelfLifeMonths: 36,
  });
  await s.CS.post(`/products/${serum.id}/transitions`, {
    action: 'start_development',
  });
  await s.CS.post(`/products/${serum.id}/transitions`, {
    action: 'mark_ready',
  });
  await s.CS.post(`/products/${serum.id}/transitions`, {
    action: 'send_to_client',
  });
  await s.CS.post(`/products/${cream.id}/transitions`, {
    action: 'start_development',
  });

  // Legal: proyek + perjanjian
  const projA = await s.LEGAL.post('/projects', {
    clientId: clientA.id,
    name: 'Kerja Sama Lini Serum 2026',
    startDate: dayOffset(-14),
    picCsId: ids.CS,
    picLegalId: ids.LEGAL,
    picOpsId: ids.OPS,
    productIds: [serum.id, cream.id],
    notes: 'Proyek demo: dua produk perawatan wajah.',
  });
  const projB = await s.LEGAL.post('/projects', {
    clientId: clientB.id,
    name: 'Kerja Sama Sabun Herbal',
    startDate: dayOffset(-3),
    picCsId: ids.CS,
    picLegalId: ids.LEGAL,
    picOpsId: ids.OPS,
    productIds: [soap.id],
  });
  await s.LEGAL.post(`/projects/${projA.id}/transitions`, {
    action: 'start_review',
  });
  const agr = await s.LEGAL.post('/agreements', {
    projectId: projA.id,
    agreementNo: 'PKS-DEMO-001',
    startDate: dayOffset(-7),
    endDate: dayOffset(358),
    specialTerms: 'Draf awal perjanjian maklon (demo).',
  });
  await s.LEGAL.post(`/agreements/${agr.id}/clauses`, {
    articleRef: 'Pasal 5',
    obligationType: 'pembayaran',
    clauseText: 'Deposit dibayar sebelum produksi dimulai.',
  });

  // OPS: tugas untuk PIC, Finance, CS, Legal
  const task = (
    pic: RoleCode,
    entityType: string,
    entityId: string,
    title: string,
    extra: object = {},
  ) =>
    s.OPS.post('/tasks', {
      entityType,
      entityId,
      title,
      picUserId: ids[pic],
      startDate: dayOffset(0),
      evidenceRequired: false,
      ...extra,
    });
  const t1 = await task(
    'PIC_TEKNIS',
    'products',
    serum.id,
    'Uji stabilitas Serum Vitamin C',
    { evidenceRequired: true },
  );
  await task(
    'PIC_TEKNIS',
    'products',
    cream.id,
    'Siapkan formula uji Krim Malam',
  );
  await task(
    'PIC_TEKNIS',
    'clients',
    clientA.id,
    'Siapkan sampel untuk presentasi ke klien',
  );
  await task(
    'FINANCE',
    'clients',
    clientA.id,
    'Verifikasi data penagihan klien',
  );
  await task(
    'CS',
    'clients',
    clientB.id,
    'Follow-up kebutuhan klien Glow Nusantara',
  );
  await task(
    'LEGAL',
    'projects',
    projA.id,
    'Review draf perjanjian PKS-DEMO-001',
  );
  await s.PIC_TEKNIS.post(`/tasks/${t1.id}/transitions`, { action: 'start' });

  console.log(
    `Data contoh dibuat: 3 klien, 3 produk, 2 proyek, 1 perjanjian, 6 tugas untuk PIC/Finance/CS/Legal.`,
  );
  void clientC;
  void projB;
}

/** Contoh PO (draft, diajukan, dan PO Induk berencana 4 tahap). Idempoten: dilewati bila klien demo sudah punya PO. */
async function seedPurchaseOrders() {
  const cs = new Session('CS');
  await cs.login(ACCOUNTS.find((a) => a.role === 'CS')!.email);
  const clients = await cs.get<{ data: { id: string }[] }>(
    '/clients?q=Demo%20Cantik',
  );
  const client = clients.data[0];
  if (!client) return;
  const existing = await cs.get<{ data: unknown[] }>(
    `/purchase-orders?clientId=${client.id}`,
  );
  if (existing.data.length) {
    console.log('PO contoh sudah ada; dilewati.');
    return;
  }
  const products = await cs.get<{ data: { id: string }[] }>(
    `/products?pageSize=5&clientId=${client.id}`,
  );
  const productId = products.data[0]?.id;
  if (!productId) return;
  const item = (qty: string, price: string) => ({
    productId,
    qtyOrdered: qty,
    uom: 'pcs',
    unitPrice: price,
  });

  // 1) Produksi Sekaligus, masih draft
  await cs.post('/purchase-orders', {
    poType: 'sekaligus',
    clientId: client.id,
    paymentTerms: 'DP 50% saat PO aktif, pelunasan sebelum serah terima',
    items: [item('3000', '25000')],
  });
  // 2) Produksi Sekaligus yang sudah diajukan: siap diverifikasi Legal dan Ops
  const submitted = await cs.post('/purchase-orders', {
    poType: 'sekaligus',
    clientId: client.id,
    items: [item('1000', '30000')],
  });
  await cs.post(`/purchase-orders/${submitted.id}/transitions`, {
    action: 'submit',
  });
  // 3) PO Induk 20.000 pcs dengan rencana 4 tahap × 5.000 pcs (Skenario Uji 3)
  const induk = await cs.post('/purchase-orders', {
    poType: 'induk',
    clientId: client.id,
    paymentTerms: 'Deposit 30% dari nilai PO Induk',
    items: [item('20000', '22000')],
  });
  for (let n = 1; n <= 4; n++)
    await cs.post(`/purchase-orders/${induk.id}/stages`, {
      stageNo: n,
      plannedQty: '5000',
      plannedDate: dayOffset(30 * n),
    });
  console.log(
    'PO contoh dibuat: 1 draft, 1 menunggu verifikasi, 1 PO Induk (4 tahap).',
  );
}

async function main() {
  const ids = await ensureAccounts();
  console.log('Akun demo siap.');
  await seedData(ids);
  await seedPurchaseOrders();
  console.log(`\nLogin (kata sandi sama untuk semua: ${PASSWORD})`);
  for (const a of ACCOUNTS) console.log(`  ${a.role.padEnd(10)} ${a.email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
