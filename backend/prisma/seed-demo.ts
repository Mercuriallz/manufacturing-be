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
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { renderDocument, type DocCtx } from './demo-docs';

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
    let res: Response;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      // login dibatasi 10x/menit: tunggu giliran alih-alih gagal
      if (res.status !== 429 || attempt >= 3) break;
      console.log('  (batas login tercapai, menunggu 65 detik)');
      await new Promise((r) => setTimeout(r, 65_000));
    }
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
  patch = <T = any>(p: string, b?: unknown) => this.call<T>('PATCH', p, b);
  put = <T = any>(p: string, b?: unknown) => this.call<T>('PUT', p, b);

  /** Unggah berkas PDF kecil lewat alur presigned (S3 maupun disk lokal) lalu tautkan ke entitas. */
  async upload(
    name: string,
    links: { entityType: string; entityId: string }[],
    docType = 'lampiran',
    docCategory = 'kerja_sama',
  ): Promise<string> {
    const bytes = Buffer.from(`%PDF-1.4\n% ${name}\n%%EOF\n`);
    const up = await this.post<{
      uploadUrl: string;
      storagePath: string;
      headers: Record<string, string>;
    }>('/documents/upload-url', {
      fileName: `${name}.pdf`,
      mimeType: 'application/pdf',
      size: bytes.length,
    });
    const url = up.uploadUrl.startsWith('/')
      ? `${API.replace(/\/api\/v1$/, '')}${up.uploadUrl}`
      : up.uploadUrl;
    const put = await fetch(url, {
      method: 'PUT',
      headers: up.headers,
      body: bytes,
    });
    if (!put.ok)
      throw new Error(
        `Unggah ${name} gagal: ${put.status} ${await put.text()}`,
      );
    const doc = await this.post<{ id: string }>('/documents', {
      name,
      docType,
      docCategory,
      storagePath: up.storagePath,
      mimeType: 'application/pdf',
      links,
    });
    return doc.id;
  }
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

/**
 * Data massal: banyak klien, produk, proyek, perjanjian, BPOM, PO, dan tugas dalam berbagai status, supaya daftar,
 * filter, dashboard, laporan, dan deadline punya isi. Dibuat lewat API (aturan bisnis sungguhan). Idempoten:
 * dilewati bila klien berawalan "Massal" sudah ada. Langkah yang gagal dicatat lalu dilewati, bukan menghentikan seed.
 */
const MARKER = 'Massal';
const CLIENT_NAMES = [
  ['PT Massal Ayu Kosmetika', 'Ayu Beauty', 'badan_usaha'],
  ['PT Massal Kirana Skincare', 'Kirana', 'badan_usaha'],
  ['PT Massal Lestari Naturals', 'Lestari', 'badan_usaha'],
  ['CV Massal Pesona Cantik', 'Pesona', 'badan_usaha'],
  ['PT Massal Dewi Sri Cosmetics', 'Dewi Sri', 'badan_usaha'],
  ['PT Massal Nusantara Glow', 'NusaGlow', 'badan_usaha'],
  ['CV Massal Jamu Wangi', 'Jamu Wangi', 'badan_usaha'],
  ['PT Massal Samudra Beauty', 'Samudra', 'badan_usaha'],
  ['Massal Putri Anindya', 'Anindya Care', 'perorangan'],
  ['PT Massal Bumi Herbal', 'Bumi Herbal', 'badan_usaha'],
  ['CV Massal Senja Ayu', 'Senja', 'badan_usaha'],
  ['PT Massal Cahaya Kulit', 'Cahaya', 'badan_usaha'],
] as const;
const PRODUCT_KINDS = [
  ['Serum Niacinamide 10%', 'Serum'],
  ['Serum Hyaluronic', 'Serum'],
  ['Krim Siang SPF30', 'Krim'],
  ['Krim Malam Retinol', 'Krim'],
  ['Sabun Cuci Muka Aloe', 'Sabun'],
  ['Toner Centella', 'Toner'],
  ['Sunscreen Gel SPF50', 'Tabir surya'],
  ['Body Lotion Shea', 'Losion'],
  ['Masker Lumpur Hijau', 'Masker'],
  ['Minyak Rambut Argan', 'Perawatan rambut'],
  ['Lip Balm Madu', 'Bibir'],
  ['Micellar Water', 'Pembersih'],
] as const;

async function seedBulk(ids: Record<RoleCode, string>) {
  const mk = (r: RoleCode) => new Session(r);
  const cs = mk('CS');
  await cs.login(ACCOUNTS.find((a) => a.role === 'CS')!.email);
  // Gelombang: pertama tanpa akhiran, kedua berakhiran " II". Setelah gelombang kedua, dilewati.
  // cari dengan nama lengkap gelombang kedua; pencarian "Massal II" tidak cocok dengan "PT Massal Ayu Kosmetika II"
  const w2 = await cs.get<{ data: unknown[] }>(
    `/clients?q=${encodeURIComponent(`${CLIENT_NAMES[0][0]} II`)}`,
  );
  if (w2.data.length) {
    console.log('Data massal sudah ada; dilewati.');
    return;
  }
  const w1 = await cs.get<{ data: unknown[] }>(`/clients?q=${MARKER}`);
  const SFX = w1.data.length ? ' II' : '';
  const s = { CS: cs } as Record<RoleCode, Session>;
  for (const a of ACCOUNTS.filter((x) => x.role !== 'CS')) {
    s[a.role] = mk(a.role);
    await s[a.role].login(a.email);
  }
  const stat = { ok: 0, skipped: 0 };
  const skipLog: string[] = [];
  const attempt = async <T>(
    label: string,
    fn: () => Promise<T>,
  ): Promise<T | undefined> => {
    try {
      const r = await fn();
      stat.ok++;
      return r;
    } catch (e) {
      stat.skipped++;
      if (skipLog.length < 12)
        skipLog.push(`${label}: ${(e as Error).message.slice(0, 160)}`);
      return undefined;
    }
  };
  const tr = (
    who: RoleCode,
    res: string,
    id: string,
    action: string,
    note?: string,
  ) =>
    attempt(`${res}/${id} ${action}`, () =>
      s[who].post(`/${res}/${id}/transitions`, { action, note }),
    );
  const reasons = (
    await s.CS.get<{ data: { id: string; name: string }[] }>('/delay-reasons')
  ).data;

  // ── Klien + kontak ───────────────────────────────────────────
  const clients: { id: string; name: string }[] = [];
  let ci = 0;
  for (const [legalName, brandName, entityType] of CLIENT_NAMES) {
    ci++;
    const c = await attempt(`klien ${legalName}`, () =>
      s.CS.post('/clients', {
        legalName: legalName + SFX,
        brandName,
        entityType,
        nib:
          entityType === 'badan_usaha'
            ? `91000${String(ci).padStart(8, '0')}`
            : undefined,
        address: `Jl. Contoh No. ${ci * 7}, ${['Jakarta', 'Bandung', 'Surabaya', 'Semarang', 'Yogyakarta', 'Medan'][ci % 6]}`,
        phone: `021-77${String(ci).padStart(5, '0')}`,
        email: `halo${ci}@massal.demo`,
        contacts: [
          {
            name: `Kontak Utama ${ci}`,
            position: 'Pemilik merek',
            phoneWa: `0812000${String(ci).padStart(4, '0')}`,
            email: `utama${ci}@massal.demo`,
            isPrimary: true,
          },
          {
            name: `Staf Pembelian ${ci}`,
            position: 'Purchasing',
            phoneWa: `0813000${String(ci).padStart(4, '0')}`,
          },
        ],
      }),
    );
    if (c) clients.push({ id: c.id, name: legalName + SFX });
  }
  // sebagian aktif, dua tetap lead, satu nonaktif
  for (const [i, c] of clients.entries()) {
    if (i < 9) await tr('CS', 'clients', c.id, 'activate');
  }
  if (clients[8]) await tr('CS', 'clients', clients[8].id, 'deactivate');
  console.log(`  klien: ${clients.length}`);

  // ── Produk + alur sampel ─────────────────────────────────────
  const products: { id: string; clientId: string; stage: string }[] = [];
  const stages = [
    'belum',
    'pengembangan',
    'siap',
    'menunggu',
    'revisi',
    'disetujui',
    'disetujui',
    'disetujui',
  ] as const;
  let pi = 0;
  for (const [i, c] of clients.entries()) {
    const n = 2 + (i % 3);
    for (let k = 0; k < n; k++) {
      const [name, category] = PRODUCT_KINDS[(pi + k) % PRODUCT_KINDS.length];
      const stage = stages[(pi + k) % stages.length];
      const p = await attempt(`produk ${name}`, () =>
        s.CS.post('/products', {
          clientId: c.id,
          name: `${name} (${clients[i].name.split(' ').slice(-1)[0]})`,
          category,
          shelfLifeMonths: [18, 24, 30, 36][(pi + k) % 4],
          formulaRef: `FRM-${String(pi + k + 100)}`,
        }),
      );
      if (!p) continue;
      products.push({ id: p.id, clientId: c.id, stage });
    }
    pi += n;
  }
  for (const p of products) {
    if (p.stage === 'belum') continue;
    await tr('CS', 'products', p.id, 'start_development');
    if (p.stage === 'pengembangan') continue;
    await tr('CS', 'products', p.id, 'mark_ready');
    if (p.stage === 'siap') continue;
    await tr('CS', 'products', p.id, 'send_to_client');
    if (p.stage === 'menunggu') continue;
    if (p.stage === 'revisi') {
      await attempt('tanggapan revisi', () =>
        s.CS.post(`/products/${p.id}/samples/response`, {
          result: 'revisi',
          clientResponseDate: dayOffset(-5),
          revisionNotes: 'Aroma terlalu kuat, mohon dikurangi.',
        }),
      );
      await tr('CS', 'products', p.id, 'request_revision');
      continue;
    }
    const ba = await attempt('BA sampel', () =>
      s.CS.upload(
        'Berita Acara Persetujuan Sampel',
        [{ entityType: 'products', entityId: p.id }],
        'berita_acara_sampel',
        'produk',
      ),
    );
    if (!ba) continue;
    await attempt('tanggapan setuju', () =>
      s.CS.post(`/products/${p.id}/samples/response`, {
        result: 'disetujui',
        clientResponseDate: dayOffset(-10),
        approvalDocId: ba,
      }),
    );
    await tr('CS', 'products', p.id, 'approve');
  }
  console.log(`  produk: ${products.length}`);

  // ── Proyek + intake + perjanjian ─────────────────────────────
  const projects: { id: string; clientId: string; name: string }[] = [];
  const active = clients.slice(0, 9);
  for (const [i, c] of active.entries()) {
    const own = products.filter((p) => p.clientId === c.id).map((p) => p.id);
    const pr = await attempt(`proyek ${c.name}`, () =>
      s.LEGAL.post('/projects', {
        clientId: c.id,
        name: `Kerja Sama ${c.name.replace(/^(PT|CV) Massal /, '')} ${2026 + (i % 2)}`,
        startDate: dayOffset(-60 + i * 7),
        picCsId: ids.CS,
        picLegalId: ids.LEGAL,
        picOpsId: ids.OPS,
        productIds: own,
        notes: 'Proyek data massal.',
      }),
    );
    if (pr) projects.push({ id: pr.id, clientId: c.id, name: pr.name });
  }
  for (const [i, p] of projects.entries()) {
    if (i === 0) continue; // tetap lead baru
    await tr('LEGAL', 'projects', p.id, 'start_review');
    if (i === 1) continue;
    if (i === 2) {
      await tr('LEGAL', 'projects', p.id, 'request_documents');
      continue;
    }
    if (i === 3) {
      await tr(
        'LEGAL',
        'projects',
        p.id,
        'reject',
        'Klien belum siap melanjutkan',
      );
      continue;
    }
    await tr('LEGAL', 'projects', p.id, 'mark_ready');
  }
  console.log(`  proyek: ${projects.length}`);

  const agreements: string[] = [];
  const agrPlan = [
    'draft',
    'review',
    'menunggu_ttd',
    'ditandatangani',
    'ditandatangani',
    'ditandatangani',
  ] as const;
  for (const [i, status] of agrPlan.entries()) {
    const p =
      projects[4 + (i % Math.max(1, projects.length - 4))] ?? projects[i];
    if (!p) continue;
    const endOffsets = [400, 400, 400, 25, 80, 300];
    const a = await attempt(`perjanjian ${i}`, () =>
      s.LEGAL.post('/agreements', {
        projectId: p.id,
        agreementNo: `PKS-MASSAL${SFX.trim()}-${String(i + 1).padStart(3, '0')}`,
        startDate: dayOffset(endOffsets[i] - 365),
        endDate: dayOffset(endOffsets[i]),
        specialTerms: 'Perjanjian maklon (data massal).',
      }),
    );
    if (!a) continue;
    agreements.push(a.id);
    await attempt('klausul', () =>
      s.LEGAL.post(`/agreements/${a.id}/clauses`, {
        articleRef: `Pasal ${3 + i}`,
        obligationType: 'pembayaran',
        clauseText: 'Pembayaran sesuai termin yang disepakati.',
      }),
    );
    await attempt('klausul 2', () =>
      s.LEGAL.post(`/agreements/${a.id}/clauses`, {
        articleRef: `Pasal ${9 + i}`,
        obligationType: 'kerahasiaan',
        clauseText: 'Para pihak menjaga kerahasiaan formula.',
      }),
    );
    if (status === 'draft') continue;
    await attempt('naskah', () =>
      s.LEGAL.upload(
        `Naskah PKS-MASSAL-${i + 1}`,
        [{ entityType: 'agreements', entityId: a.id }],
        'perjanjian',
      ),
    );
    await tr('LEGAL', 'agreements', a.id, 'submit_review');
    if (status === 'review') continue;
    await tr('DIR', 'agreements', a.id, 'approve');
    if (status === 'menunggu_ttd') continue;
    await attempt('tgl TTD', () =>
      s.LEGAL.patch(`/agreements/${a.id}`, {
        signedDate: dayOffset(endOffsets[i] - 365 - 2),
      }),
    );
    await tr('LEGAL', 'agreements', a.id, 'mark_signed');
  }
  console.log(`  perjanjian: ${agreements.length}`);

  // ── BPOM ─────────────────────────────────────────────────────
  const approved = products.filter((p) => p.stage === 'disetujui');
  const bpomPlan = [
    'persiapan',
    'siap',
    'diajukan',
    'perbaikan',
    'terbit',
    'terbit',
    'menunggu_dok',
    'khusus',
  ] as const;
  let bi = 0;
  for (const p of approved) {
    const plan = bpomPlan[bi % bpomPlan.length];
    bi++;
    const b = await attempt(`bpom ${p.id}`, () =>
      s.CS.post('/bpom-notifications', {
        productId: p.id,
        picUserId: ids.PIC_TEKNIS,
      }),
    );
    if (!b) continue;
    if (plan === 'persiapan') continue;
    await attempt('bpom tgl ajuan', () =>
      s.CS.patch(`/bpom-notifications/${b.id}`, {
        submittedDate: dayOffset(-120 + bi * 9),
      }),
    );
    await tr('CS', 'bpom-notifications', b.id, 'mark_ready');
    if (plan === 'siap') continue;
    await tr('CS', 'bpom-notifications', b.id, 'submit');
    if (plan === 'diajukan') continue;
    if (plan === 'perbaikan') {
      await tr('CS', 'bpom-notifications', b.id, 'request_revision');
      continue;
    }
    if (plan === 'menunggu_dok') {
      await tr('CS', 'bpom-notifications', b.id, 'request_documents');
      continue;
    }
    if (plan === 'khusus') {
      await tr('CS', 'bpom-notifications', b.id, 'mark_special');
      continue;
    }
    // terbit: satu lama (deadline 6 bulan sudah terlewat), satu baru
    const noticeOffset = bi === 5 ? -200 : -40;
    const notice = dayOffset(noticeOffset);
    await attempt('bpom data terbit', () =>
      s.CS.patch(`/bpom-notifications/${b.id}`, {
        submittedDate: dayOffset(noticeOffset - 14),
        notificationNo: `NA1826${String(1000 + bi)}`,
        noticeDate: notice,
        issuedDate: notice,
        expiryDate: dayOffset(1200),
      }),
    );
    await tr('CS', 'bpom-notifications', b.id, 'issue');
  }
  console.log('  BPOM: dibuat untuk produk yang sampelnya disetujui');

  // ── Purchase Order ───────────────────────────────────────────
  let poCount = 0;
  const poPlan = [
    'draft',
    'draft',
    'verifikasi',
    'verifikasi_legal',
    'menunggu_approval',
    'menunggu_ttd',
    'aktif',
    'aktif',
    'induk',
    'induk_aktif',
    'batal',
    'dalam_pembatalan',
  ] as const;
  for (const [i, plan] of poPlan.entries()) {
    const c = active[i % active.length];
    const own = approved.filter((p) => p.clientId === c.id);
    const prod = own[0] ?? products.find((p) => p.clientId === c.id);
    if (!prod) continue;
    const isInduk = plan.startsWith('induk');
    const qty = isInduk ? '12000' : String(1000 + i * 500);
    const po = await attempt(`PO ${plan}`, () =>
      s.CS.post('/purchase-orders', {
        poType: isInduk ? 'induk' : 'sekaligus',
        clientId: c.id,
        paymentTerms: isInduk
          ? 'Deposit 30% dari nilai PO Induk'
          : 'DP 50% saat PO aktif, pelunasan sebelum serah terima',
        items: [
          {
            productId: prod.id,
            qtyOrdered: qty,
            uom: 'pcs',
            unitPrice: String(18000 + i * 1500),
          },
        ],
      }),
    );
    if (!po) continue;
    poCount++;
    if (isInduk)
      for (let n = 1; n <= 3; n++)
        await attempt('tahap', () =>
          s.CS.post(`/purchase-orders/${po.id}/stages`, {
            stageNo: n,
            plannedQty: '4000',
            plannedDate: dayOffset(30 * n),
          }),
        );
    if (plan === 'draft') continue;
    if (plan === 'batal') {
      await tr('CS', 'purchase-orders', po.id, 'cancel');
      continue;
    }
    await tr('CS', 'purchase-orders', po.id, 'submit');
    if (plan === 'verifikasi') continue;
    await tr('LEGAL', 'purchase-orders', po.id, 'verify_legal');
    if (plan === 'verifikasi_legal') continue;
    await tr('OPS', 'purchase-orders', po.id, 'verify_ops');
    await tr('CS', 'purchase-orders', po.id, 'verify_ok');
    if (plan === 'menunggu_approval') continue;
    await tr('DIR', 'purchase-orders', po.id, 'approve');
    if (plan === 'menunggu_ttd') continue;
    await attempt('tgl TTD PO', () =>
      s.CS.patch(`/purchase-orders/${po.id}`, {
        clientSignedDate: dayOffset(-3 - i),
      }),
    );
    await attempt('PO bertanda tangan', () =>
      s.CS.upload(
        `PO bertanda tangan ${po.poNo ?? i}`,
        [{ entityType: 'purchase_orders', entityId: po.id }],
        'po_bertanda_tangan',
        'kerja_sama',
      ),
    );
    await tr('CS', 'purchase-orders', po.id, 'client_signed');
    if (plan === 'dalam_pembatalan')
      await tr(
        'CS',
        'purchase-orders',
        po.id,
        'request_cancel',
        'Klien membatalkan rencana produksi',
      );
  }
  console.log(`  PO: ${poCount}`);

  // ── Tugas ────────────────────────────────────────────────────
  const titles = [
    'Kumpulkan dokumen legalitas klien',
    'Siapkan formula uji',
    'Uji stabilitas dipercepat',
    'Kirim sampel ke klien',
    'Follow-up tanggapan sampel',
    'Susun draf addendum',
    'Verifikasi kemasan primer',
    'Cek ketersediaan bahan baku',
    'Siapkan dokumen BPOM',
    'Rapat evaluasi proyek',
    'Perbarui data kontak klien',
    'Review klausul pembayaran',
  ];
  const picRoles: RoleCode[] = ['PIC_TEKNIS', 'CS', 'LEGAL', 'FINANCE', 'OPS'];
  let ti = 0;
  const taskPlan = [
    'belum',
    'proses',
    'proses',
    'menunggu_klien',
    'menunggu_internal',
    'revisi',
    'selesai',
    'selesai',
    'batal',
  ] as const;
  for (let n = 0; n < 36; n++) {
    const c = clients[n % clients.length];
    const pic = picRoles[n % picRoles.length];
    const plan = taskPlan[n % taskPlan.length];
    const t = await attempt('tugas', () =>
      s.OPS.post('/tasks', {
        entityType:
          n % 3 === 0 && products[n % products.length] ? 'products' : 'clients',
        entityId:
          n % 3 === 0 && products[n % products.length]
            ? products[n % products.length].id
            : c.id,
        title: `${titles[n % titles.length]} (${c.name.replace(/^(PT|CV) Massal /, '')})`,
        picUserId: ids[pic],
        startDate: dayOffset(-20 + (n % 25)),
        evidenceRequired: plan === 'selesai',
      }),
    );
    if (!t) continue;
    ti++;
    if (plan === 'belum') continue;
    const me = s[pic];
    const run = (a: string) =>
      attempt(`tugas ${t.id} ${a}`, () =>
        me.post(`/tasks/${t.id}/transitions`, { action: a }),
      );
    await run('start');
    if (plan === 'proses') continue;
    if (plan === 'selesai') {
      await attempt('bukti', () =>
        me.upload(
          `Bukti tugas ${t.id}`,
          [{ entityType: 'tasks', entityId: t.id }],
          'bukti',
          'operasional',
        ),
      );
      await run('complete');
      continue;
    }
    if (plan === 'batal') {
      await run('cancel');
      continue;
    }
    const reason = reasons[(n * 3) % reasons.length];
    await attempt('penyebab', () =>
      me.put(`/tasks/${t.id}/delay-reason`, {
        delayReasonId: reason.id,
        delayNote: 'Menunggu pihak terkait (data massal).',
      }),
    );
    await run(
      plan === 'menunggu_klien'
        ? 'wait_client'
        : plan === 'menunggu_internal'
          ? 'wait_internal'
          : 'request_revision',
    );
  }
  console.log(`  tugas: ${ti}`);
  console.log(
    `Data massal selesai: ${stat.ok} langkah berhasil, ${stat.skipped} dilewati.`,
  );
  for (const l of skipLog) console.log(`   - ${l}`);
}

const iso = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Data keuangan: permintaan invoice (CS) → penerbitan, pengiriman, pembayaran (Finance), lewat API supaya semua
 * aturan bisnis berlaku. Menyebar ke semua status: diajukan, diperiksa, dikembalikan, terbit, menunggu, sebagian,
 * lunas, terlambat, dan pembayaran menunggu verifikasi atau ditolak. Idempoten: dilewati bila sudah ada permintaan.
 */
async function seedFinance() {
  const cs = new Session('CS');
  const fin = new Session('FINANCE');
  await cs.login(ACCOUNTS.find((a) => a.role === 'CS')!.email);
  await fin.login(ACCOUNTS.find((a) => a.role === 'FINANCE')!.email);
  // PO yang masih verifikasi atau menunggu approval dimajukan beberapa buah lewat jalur resmi (verifikasi Legal/Ops, approval Direktur)
  const legalS = new Session('LEGAL');
  const opsS = new Session('OPS');
  const dirS = new Session('DIR');
  await legalS.login(ACCOUNTS.find((a) => a.role === 'LEGAL')!.email);
  await opsS.login(ACCOUNTS.find((a) => a.role === 'OPS')!.email);
  await dirS.login(ACCOUNTS.find((a) => a.role === 'DIR')!.email);
  const early = await prisma.purchaseOrder.findMany({
    where: {
      status: { in: ['verifikasi', 'menunggu_approval'] },
      deletedAt: null,
    },
    orderBy: { id: 'asc' },
    take: 10,
  });
  let advanced = 0;
  for (const po of early) {
    if (advanced >= 6) break;
    const act = (who: Session, action: string) =>
      who.post(`/purchase-orders/${po.id}/transitions`, { action });
    try {
      if (po.status === 'verifikasi') {
        await act(legalS, 'verify_legal').catch(() => undefined);
        await act(opsS, 'verify_ops').catch(() => undefined);
        await act(cs, 'verify_ok');
      }
      await act(dirS, 'approve');
      advanced++;
    } catch (e) {
      console.log(
        `   - PO ${po.poNo} belum dapat dimajukan: ${(e as Error).message.slice(0, 110)}`,
      );
    }
  }
  // PO yang menunggu TTD klien dimajukan ke aktif lewat jalur resmi supaya ada cukup PO untuk ditagih (sisakan 3 sebagai contoh)
  for (const po of await prisma.purchaseOrder.findMany({
    where: { status: 'menunggu_ttd_klien', deletedAt: null },
    orderBy: { id: 'asc' },
    take: Math.max(
      0,
      (await prisma.purchaseOrder.count({
        where: { status: 'menunggu_ttd_klien', deletedAt: null },
      })) - 3,
    ),
  })) {
    try {
      await cs.patch(`/purchase-orders/${po.id}`, {
        clientSignedDate: dayOffset(-10),
      });
      await cs.upload(
        `PO bertanda tangan ${po.poNo}`,
        [{ entityType: 'purchase_orders', entityId: String(po.id) }],
        'po_bertanda_tangan',
        'kerja_sama',
      );
      await cs.post(`/purchase-orders/${po.id}/transitions`, {
        action: 'client_signed',
      });
    } catch (e) {
      console.log(
        `   - PO ${po.poNo} tidak dapat diaktifkan: ${(e as Error).message.slice(0, 120)}`,
      );
    }
  }
  const billed = new Set(
    (
      await prisma.invoiceRequest.findMany({
        where: { deletedAt: null },
        select: { poId: true },
      })
    ).map((r) => r.poId),
  );
  const pos = (
    await prisma.purchaseOrder.findMany({
      where: { status: 'aktif', frozen: false, deletedAt: null },
      orderBy: { id: 'asc' },
    })
  ).filter((p) => !billed.has(p.id));
  if (!pos.length) {
    console.log('Data keuangan sudah ada; dilewati.');
    return;
  }
  // skenario berputar mulai dari yang paling sedikit terwakili: variasi tetap muncul walau dijalankan bertahap
  const offset = billed.size;
  let ok = 0;
  const skipped: string[] = [];
  const step = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      ok++;
    } catch (e) {
      skipped.push(`${label}: ${(e as Error).message.slice(0, 140)}`);
    }
  };
  const money = (v: { toString(): string }, pct: number) =>
    (Math.round(Number(v.toString()) * pct) / 100).toFixed(2);
  const bukti = (name: string, payId: string) =>
    fin.upload(
      name,
      [{ entityType: 'payments', entityId: payId }],
      'bukti_transfer',
      'keuangan',
    );

  for (const [i, po] of pos.entries()) {
    const poId = String(po.id);
    const induk = po.poType === 'induk';
    const type = induk ? 'deposit' : 'uang_muka';
    const amount = induk
      ? money(po.totalValue, Number(po.depositPct ?? 30))
      : money(po.totalValue, Number(po.dpPct ?? 50));
    const scenario = (i + offset) % 8;
    let req: { id: string } | undefined;
    await step(`permintaan ${po.poNo}`, async () => {
      req = await cs.post('/invoice-requests', {
        poId,
        invoiceType: type,
        amount,
        billingBasis: induk
          ? 'Deposit sesuai PO Induk yang telah ditandatangani klien'
          : 'Uang muka sesuai PO yang telah ditandatangani klien',
      });
    });
    if (!req) continue;
    const r = req;
    if (scenario === 0) continue; // tetap diajukan
    if (scenario === 1) {
      await step('periksa', () =>
        fin.post(`/invoice-requests/${r.id}/transitions`, {
          action: 'start_review',
        }),
      );
      continue;
    }
    if (scenario === 2) {
      await step('kembalikan', () =>
        fin.post(`/invoice-requests/${r.id}/transitions`, {
          action: 'return',
          note: 'Dasar tagihan belum sesuai dengan termin di PO, mohon dicek ulang.',
        }),
      );
      continue;
    }
    // sisanya diterbitkan; skenario 7 sudah lewat jatuh tempo
    let inv: { id: string; invoiceNo: string } | undefined;
    await step(`terbit ${po.poNo}`, async () => {
      inv = await fin.post('/invoices', {
        invoiceRequestId: r.id,
        issueDate: scenario === 7 ? dayOffset(-60) : dayOffset(-5),
        dueDate: scenario === 7 ? dayOffset(-30) : dayOffset(25),
      });
    });
    if (!inv || scenario === 3) continue; // 3: terbit, belum dikirim
    const invoice = inv;
    await upload(fin, `Invoice ${invoice.invoiceNo}`, invoice.id);
    await step('kirim', () =>
      fin.post(`/invoices/${invoice.id}/transitions`, { action: 'send' }),
    );
    const pay = async (value: string, verdict?: 'verify' | 'reject') => {
      const p = await fin.post<{ id: string }>('/payments', {
        invoiceId: invoice.id,
        amount: value,
        paymentDate: dayOffset(-2),
      });
      await bukti(`Bukti Transfer ${invoice.invoiceNo}`, p.id);
      const docs = await fin.get<{ data: { id: string }[] }>(
        `/documents?entityType=payments&entityId=${p.id}`,
      );
      await fin.patch(`/payments/${p.id}`, { proofDocId: docs.data[0].id });
      if (verdict === 'verify')
        await fin.post(`/payments/${p.id}/transitions`, { action: 'verify' });
      if (verdict === 'reject')
        await fin.post(`/payments/${p.id}/transitions`, {
          action: 'reject',
          note: 'Nominal pada bukti tidak sama dengan mutasi rekening.',
        });
    };
    if (scenario === 4)
      await step('bayar sebagian', () =>
        pay(money({ toString: () => amount }, 40), 'verify'),
      );
    if (scenario === 5) {
      await step('bayar lunas', () => pay(amount, 'verify'));
      if (!induk)
        // sisa nilai PO ditagihkan sebagai pelunasan, sudah dikirim ke klien dan belum dibayar
        await step('pelunasan', async () => {
          const rest = (
            Number(po.totalValue.toString()) - Number(amount)
          ).toFixed(2);
          const r2 = await cs.post<{ id: string }>('/invoice-requests', {
            poId,
            invoiceType: 'pelunasan',
            amount: rest,
            billingBasis: 'Pelunasan setelah produksi dan QC selesai',
          });
          const i2 = await fin.post<{ id: string; invoiceNo: string }>(
            '/invoices',
            {
              invoiceRequestId: r2.id,
              issueDate: dayOffset(-1),
              dueDate: dayOffset(29),
            },
          );
          await upload(fin, `Invoice ${i2.invoiceNo}`, i2.id);
          await fin.post(`/invoices/${i2.id}/transitions`, { action: 'send' });
        });
    }
    if (scenario === 6) {
      await step('bayar menunggu', () =>
        pay(money({ toString: () => amount }, 30)),
      );
      await step('bayar ditolak', () =>
        pay(money({ toString: () => amount }, 20), 'reject'),
      );
    }
  }
  console.log(
    `Data keuangan selesai: ${ok} langkah berhasil, ${skipped.length} dilewati.`,
  );
  for (const l of skipped) console.log(`   - ${l}`);

  async function upload(f: Session, name: string, invoiceId: string) {
    await f.upload(
      name,
      [{ entityType: 'invoices', entityId: invoiceId }],
      'invoice',
      'keuangan',
    );
  }
}

/**
 * Deposit dalam berbagai status lewat jalur resmi API: diterima, ditahan, siap kembali (menunggu persetujuan / sudah disetujui
 * dan lewat batas), dikembalikan, dan dalam pemeriksaan (PO Induk batal). Idempoten: hanya menyentuh Deposit yang masih `ditagih`.
 */
async function seedDeposits() {
  const mk = async (role: RoleCode) => {
    const s = new Session(role);
    await s.login(ACCOUNTS.find((a) => a.role === role)!.email);
    return s;
  };
  const [cs, fin, ops, legal, dir] = await Promise.all([
    mk('CS'),
    mk('FINANCE'),
    mk('OPS'),
    mk('LEGAL'),
    mk('DIR'),
  ]);

  // Induk aktif yang belum ditagih Deposit-nya ikut ditagih, supaya skenario cukup banyak
  const billed = new Set(
    (
      await prisma.deposit.findMany({
        where: { deletedAt: null },
        select: { masterPoId: true },
      })
    ).map((d) => d.masterPoId),
  );
  for (const po of await prisma.purchaseOrder.findMany({
    where: { poType: 'induk', status: 'aktif', frozen: false, deletedAt: null },
    orderBy: { id: 'asc' },
  })) {
    if (billed.has(po.id)) continue;
    try {
      const amount = (
        (Number(po.totalValue.toString()) * Number(po.depositPct ?? 30)) /
        100
      ).toFixed(2);
      const req = await cs.post('/invoice-requests', {
        poId: String(po.id),
        invoiceType: 'deposit',
        amount,
        billingBasis: 'Deposit sesuai PO Induk yang telah ditandatangani klien',
      });
      await fin.post('/invoices', {
        invoiceRequestId: req.id,
        issueDate: dayOffset(-30),
        dueDate: dayOffset(-10),
      });
    } catch (e) {
      console.log(
        `   - Deposit ${po.poNo} tidak dapat ditagih: ${(e as Error).message.slice(0, 110)}`,
      );
    }
  }

  const deposits = await prisma.deposit.findMany({
    where: { status: 'ditagih', deletedAt: null },
    include: { masterPo: true },
    orderBy: { id: 'asc' },
  });
  if (!deposits.length) {
    console.log('Data Deposit sudah ada; dilewati.');
    return;
  }

  /** Kirim, verifikasi pembayaran yang menunggu, lalu lunasi sisa tagihan. */
  const settle = async (invoiceId: bigint, paidOn: string) => {
    const inv = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    if (inv.status === 'terbit')
      await fin.post(`/invoices/${invoiceId}/transitions`, { action: 'send' });
    for (const p of await prisma.payment.findMany({
      where: { invoiceId, status: 'menunggu_verifikasi' },
    }))
      await fin.post(`/payments/${p.id}/transitions`, { action: 'verify' });
    const now = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    if (now.status === 'lunas' || now.status === 'batal') return;
    const pay = await fin.post<{ id: string }>('/payments', {
      invoiceId: String(invoiceId),
      amount: now.outstanding.toFixed(2),
      paymentDate: paidOn,
    });
    const doc = await fin.upload(
      `Bukti Transfer ${now.invoiceNo}`,
      [{ entityType: 'payments', entityId: pay.id }],
      'bukti_transfer',
      'keuangan',
    );
    await fin.patch(`/payments/${pay.id}`, { proofDocId: doc });
    await fin.post(`/payments/${pay.id}/transitions`, { action: 'verify' });
  };

  /** PO Parsial 10% dari komitmen Induk, diaktifkan lewat jalur resmi, lengkap dengan uang muka. */
  const partial = async (po: (typeof deposits)[number]['masterPo']) => {
    const item = await prisma.purchaseOrderItem.findFirstOrThrow({
      where: { poId: po.id, deletedAt: null },
    });
    const qty = Math.max(
      1,
      Math.floor(Number(item.qtyOrdered.toString()) / 10),
    );
    const p = await cs.post<{ id: string; totalValue: string }>(
      '/purchase-orders',
      {
        poType: 'parsial',
        clientId: String(po.clientId),
        parentPoId: String(po.id),
        items: [
          {
            productId: String(item.productId),
            qtyOrdered: String(qty),
            uom: item.uom,
            unitPrice: item.unitPrice?.toFixed(2),
          },
        ],
      },
    );
    const act = (who: Session, action: string) =>
      who.post(`/purchase-orders/${p.id}/transitions`, { action });
    await act(cs, 'submit');
    await act(legal, 'verify_legal');
    await act(ops, 'verify_ops');
    await act(cs, 'verify_ok');
    await act(dir, 'approve');
    await cs.patch(`/purchase-orders/${p.id}`, {
      clientSignedDate: dayOffset(-40),
    });
    await cs.upload(
      `PO bertanda tangan parsial ${po.poNo}`,
      [{ entityType: 'purchase_orders', entityId: p.id }],
      'po_bertanda_tangan',
      'kerja_sama',
    );
    await act(cs, 'client_signed');
    const req = await cs.post<{ id: string }>('/invoice-requests', {
      poId: p.id,
      invoiceType: 'uang_muka',
      amount: (Number(p.totalValue) / 2).toFixed(2),
      billingBasis: 'Uang muka tahap produksi',
    });
    const inv = await fin.post<{ id: string }>('/invoices', {
      invoiceRequestId: req.id,
      issueDate: dayOffset(-30),
      dueDate: dayOffset(-15),
    });
    return BigInt(inv.id);
  };

  // urutan skenario: 0 diterima, 1 ditahan (invoice tahap belum lunas), 2 siap kembali (menunggu Direktur),
  // 3 siap kembali disetujui dan lewat batas, 4 dikembalikan, 5 dalam pemeriksaan (PO Induk batal)
  let ok = 0;
  for (const [i, dep] of deposits.entries()) {
    const sc = i % 6;
    const id = String(dep.id);
    const base = sc === 3 ? -22 : -5; // skenario 3 sengaja lama supaya melewati 7 Hari Kerja
    try {
      if (!dep.invoiceId) continue;
      await settle(dep.invoiceId, dayOffset(base - 2));
      if (sc === 0) {
        ok++;
        continue;
      }
      const tahap = await partial(dep.masterPo);
      await fin.post(`/deposits/${id}/transitions`, { action: 'hold' });
      if (sc === 1) {
        ok++;
        continue;
      }
      if (sc === 5) {
        await settle(tahap, dayOffset(base - 1));
        await cs.post(`/purchase-orders/${dep.masterPoId}/transitions`, {
          action: 'request_cancel',
        });
        await fin.post(`/deposits/${id}/transitions`, {
          action: 'start_review',
        });
        await legal.post(`/deposits/${id}/transitions`, {
          action: 'legal_check',
          note: 'Pasal pembatalan PKS dan ketentuan Deposit sudah diperiksa; rekomendasi diserahkan ke Direktur.',
        });
        ok++;
        continue;
      }
      await settle(tahap, dayOffset(base - 1));
      await ops.post(`/deposits/${id}/commitment`, {
        completedDate: dayOffset(base),
      });
      await fin.post(`/deposits/${id}/transitions`, { action: 'mark_ready' });
      if (sc === 2) {
        ok++;
        continue;
      }
      await dir.post(`/deposits/${id}/transitions`, {
        action: 'approve_refund',
        note: 'Komitmen selesai dan seluruh tagihan lunas.',
      });
      if (sc === 4) {
        const t = await fin.upload(
          `Bukti Transfer Pengembalian Deposit ${dep.masterPo.poNo}`,
          [{ entityType: 'deposits', entityId: id }],
          'bukti_transfer',
          'keuangan',
        );
        await fin.post(`/deposits/${id}/transfers`, {
          txnDate: dayOffset(-1),
          proofDocId: t,
        });
        await fin.post(`/deposits/${id}/transitions`, { action: 'refund' });
      }
      ok++;
    } catch (e) {
      console.log(
        `   - Deposit ${dep.masterPo.poNo} skenario ${sc}: ${(e as Error).message.slice(0, 140)}`,
      );
    }
  }
  console.log(`Data Deposit selesai: ${ok} dari ${deposits.length} skenario.`);
}

/** Tambah dokumen (NIB/NPWP klien, spesifikasi produk, dokumen BPOM, brief proyek) untuk entitas yang belum punya dokumen. */
async function seedDocuments() {
  const cs = new Session('CS');
  await cs.login(ACCOUNTS.find((a) => a.role === 'CS')!.email);
  const has = async (type: string) =>
    new Set(
      (
        await prisma.documentLink.findMany({
          where: { entityType: type, deletedAt: null },
          select: { entityId: true },
        })
      ).map((l) => l.entityId),
    );
  let n = 0;
  const add = async (
    name: string,
    type: string,
    id: bigint,
    docType: string,
    cat: string,
  ) => {
    try {
      await cs.upload(
        name,
        [{ entityType: type, entityId: String(id) }],
        docType,
        cat,
      );
      n++;
    } catch (e) {
      console.log(
        `   - dokumen dilewati (${name}): ${(e as Error).message.slice(0, 120)}`,
      );
    }
  };
  const hasC = await has('clients');
  for (const c of await prisma.client.findMany({
    where: { deletedAt: null },
  })) {
    if (hasC.has(c.id)) continue;
    await add(`NIB ${c.legalName}`, 'clients', c.id, 'dokumen_klien', 'klien');
    await add(`NPWP ${c.legalName}`, 'clients', c.id, 'dokumen_klien', 'klien');
  }
  const hasP = await has('products');
  for (const p of await prisma.product.findMany({
    where: { deletedAt: null },
    take: 60,
  })) {
    if (hasP.has(p.id)) continue;
    await add(
      `Spesifikasi ${p.name}`,
      'products',
      p.id,
      'dokumen_produk',
      'produk',
    );
  }
  const hasB = await has('bpom_notifications');
  for (const b of await prisma.bpomNotification.findMany({
    where: { deletedAt: null },
    include: { product: true },
  })) {
    if (hasB.has(b.id)) continue;
    await add(
      `Dokumen Notifikasi BPOM ${b.product.name}`,
      'bpom_notifications',
      b.id,
      'dokumen_bpom',
      'produk',
    );
  }
  const hasJ = await has('projects');
  for (const j of await prisma.project.findMany({
    where: { deletedAt: null },
  })) {
    if (hasJ.has(j.id)) continue;
    await add(
      `Brief Proyek ${j.name}`,
      'projects',
      j.id,
      'generic',
      'kerja_sama',
    );
  }
  console.log(`Dokumen tambahan dibuat: ${n}`);
}

/** Timpa berkas dummy di penyimpanan lokal dengan PDF yang menyerupai dokumen aslinya, sesuai data entitas tertaut. */
async function backfillDocuments() {
  if (process.env.S3_BUCKET) {
    console.log(
      'S3 aktif: isi berkas tidak ditimpa (hanya untuk penyimpanan lokal).',
    );
    return;
  }
  const root = path.resolve(process.env.STORAGE_LOCAL_DIR || './storage');
  const docs = await prisma.document.findMany({
    where: { deletedAt: null },
    include: {
      documentVersionsByDocument: true,
      documentLinksByDocument: { where: { deletedAt: null } },
    },
  });
  let ok = 0;
  for (const d of docs) {
    const link = d.documentLinksByDocument[0];
    const ctx: DocCtx = {
      docType: d.docType ?? 'generic',
      name: d.name,
      docNumber: d.docNumber,
      docDate: iso(d.docDate) ?? iso(d.createdAt),
    };
    if (link) {
      const id = link.entityId;
      let clientId: bigint | null = null;
      if (link.entityType === 'clients') clientId = id;
      if (link.entityType === 'products') {
        const p = await prisma.product.findUnique({ where: { id } });
        if (p) {
          clientId = p.clientId;
          ctx.product = {
            name: p.name,
            code: p.productCode,
            category: p.category,
            shelfLife: p.shelfLifeMonths,
            formulaRef: p.formulaRef,
            spec: p.specification,
          };
        }
      }
      if (link.entityType === 'projects') {
        const j = await prisma.project.findUnique({ where: { id } });
        if (j) {
          clientId = j.clientId;
          ctx.project = { name: j.name, code: j.projectCode };
        }
      }
      if (link.entityType === 'agreements') {
        const a = await prisma.agreement.findUnique({
          where: { id },
          include: { project: true, agreementClausesByAgreement: true },
        });
        if (a) {
          clientId = a.project.clientId;
          ctx.project = { name: a.project.name, code: a.project.projectCode };
          ctx.agreement = {
            no: a.agreementNo,
            start: iso(a.startDate),
            end: iso(a.endDate),
            signed: iso(a.signedDate),
            status: a.signStatus,
            clauses: a.agreementClausesByAgreement.map((c) => ({
              ref: c.articleRef,
              type: c.obligationType,
              text: c.clauseText,
            })),
          };
        }
      }
      if (link.entityType === 'purchase_orders') {
        const po = await prisma.purchaseOrder.findUnique({
          where: { id },
          include: { purchaseOrderItemsByPo: { include: { product: true } } },
        });
        if (po) {
          clientId = po.clientId;
          ctx.po = {
            no: po.poNo,
            type: po.poType,
            status: po.status,
            total: po.totalValue.toString(),
            terms: po.paymentTerms,
            signed: iso(po.clientSignedDate),
            items: po.purchaseOrderItemsByPo.map((i) => ({
              product: i.product.name,
              qty: i.qtyOrdered.toString(),
              uom: i.uom,
              price: i.unitPrice?.toString() ?? null,
              subtotal: i.subtotal?.toString() ?? null,
            })),
          };
        }
      }
      if (link.entityType === 'bpom_notifications') {
        const b = await prisma.bpomNotification.findUnique({
          where: { id },
          include: { product: true },
        });
        if (b) {
          clientId = b.product.clientId;
          ctx.bpom = {
            product: b.product.name,
            no: b.notificationNo,
            submitted: iso(b.submittedDate),
            notice: iso(b.noticeDate),
            issued: iso(b.issuedDate),
            expiry: iso(b.expiryDate),
            status: b.status,
          };
        }
      }
      if (link.entityType === 'invoices') {
        const v = await prisma.invoice.findUnique({
          where: { id },
          include: { po: true },
        });
        if (v) {
          clientId = v.clientId;
          ctx.invoice = {
            no: v.invoiceNo,
            type: v.invoiceType,
            amount: v.amount.toString(),
            issue: iso(v.issueDate),
            due: iso(v.dueDate),
            status: v.status,
            paid: v.paidAmount.toString(),
            poNo: v.po.poNo,
          };
        }
      }
      if (link.entityType === 'payments') {
        const pay = await prisma.payment.findUnique({
          where: { id },
          include: { invoice: true },
        });
        if (pay) {
          clientId = pay.invoice.clientId;
          ctx.payment = {
            amount: pay.amount.toString(),
            date: iso(pay.paymentDate) ?? '',
            invoiceNo: pay.invoice.invoiceNo,
            status: pay.status,
          };
        }
      }
      if (link.entityType === 'tasks') {
        const t = await prisma.task.findUnique({ where: { id } });
        if (t) {
          const pic = t.picUserId
            ? await prisma.user.findUnique({ where: { id: t.picUserId } })
            : null;
          ctx.task = {
            title: t.title,
            pic: pic?.name ?? null,
            start: iso(t.startDate),
            status: t.status,
            note: t.delayNote,
          };
          if (t.entityType === 'products') {
            const p = await prisma.product.findUnique({
              where: { id: t.entityId },
            });
            clientId = p?.clientId ?? null;
          } else if (t.entityType === 'projects') {
            clientId =
              (await prisma.project.findUnique({ where: { id: t.entityId } }))
                ?.clientId ?? null;
          } else if (t.entityType === 'clients') clientId = t.entityId;
        }
      }
      if (clientId) {
        const c = await prisma.client.findUnique({ where: { id: clientId } });
        if (c)
          ctx.client = {
            name: c.legalName,
            address: c.address,
            nib: c.nib,
            email: c.email,
          };
      }
    }
    const bytes = await renderDocument(ctx);
    for (const v of d.documentVersionsByDocument) {
      const file = path.join(root, v.storagePath);
      if (!existsSync(file)) continue;
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      ok++;
    }
  }
  console.log(
    `Berkas dokumen diganti dengan PDF realistis: ${ok} dari ${docs.length} dokumen.`,
  );
}

async function main() {
  if (process.env.DEMO_DOCS_ONLY) {
    await backfillDocuments();
    return;
  }
  const ids = await ensureAccounts();
  console.log('Akun demo siap.');
  await seedData(ids);
  await seedPurchaseOrders();
  await seedBulk(ids);
  await seedFinance();
  await seedDeposits();
  await seedDocuments();
  await backfillDocuments();
  console.log(`\nLogin (kata sandi sama untuk semua: ${PASSWORD})`);
  for (const a of ACCOUNTS) console.log(`  ${a.role.padEnd(10)} ${a.email}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
