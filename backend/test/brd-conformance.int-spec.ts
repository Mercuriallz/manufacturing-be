/**
 * Kesesuaian dengan docs/BRD.md (v1.0 + v1.1). Fakta di bawah ditranskripsikan dari BRD, bukan diturunkan dari kode,
 * sehingga test ini gagal bila skema atau seed menyimpang dari dokumen sumber.
 */
import { ConfigService } from '@nestjs/config';
import * as E from '../src/common/enums/db-enums';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ClockService } from '../src/common/time/clock.service';
import { SettingsService } from '../src/common/settings/settings.service';
import { HolidayCalendarService } from '../src/common/time/holiday-calendar.service';
import { MODEL_TABLES } from '../src/common/authz/model-tables';

const uniq = (p: string) =>
  `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sorted = (a: readonly string[]) => [...a].sort();

describe('Kesesuaian BRD', () => {
  const prisma = new PrismaService(
    { get: () => process.env.DATABASE_URL } as unknown as ConfigService<
      never,
      true
    >,
    new ClockService(),
  );
  afterAll(() => prisma.onModuleDestroy());

  describe('§38 + §10: entitas yang diwajibkan BRD', () => {
    // BRD menyebut tiga nama yang di skema dipetakan ke tabel lain (keputusan desain, dicatat di spec).
    const MAPPED: Record<string, string[]> = {
      packaging_inventory: ['packaging_items', 'inventory_batches'],
      raw_material_records: ['raw_materials', 'inventory_batches'],
      sla_configurations: ['deadline_rules'], // kind = 'sla' (BRD XIII.4: dibedakan dari kontraktual)
    };
    const REQUIRED =
      `users roles clients client_contacts products projects agreements agreement_clauses bpom_notifications purchase_orders
      purchase_order_items production_stages production_batches production_records qc_records retained_samples packaging_inventory
      raw_material_records invoices payments deposits reconciliations deliveries handover_records complaints documents document_versions
      tasks task_assignments deadlines notifications activity_logs holidays approval_records
      suppliers raw_materials packaging_items inventory_locations inventory_batches inventory_transactions stock_allocations stock_opname
      purchase_requests approval_workflows finance_transactions communication_channels communication_logs communication_attachments
      email_accounts whatsapp_integrations sla_configurations system_settings`.split(
        /\s+/,
      );

    it('semua entitas BRD ada sebagai tabel (atau dipetakan secara eksplisit)', () => {
      const tables = new Set(Object.values(MODEL_TABLES));
      const missing = REQUIRED.flatMap((t) =>
        tables.has(t) ? [] : (MAPPED[t] ?? [t]).filter((m) => !tables.has(m)),
      );
      expect(missing).toEqual([]);
    });
  });

  describe('status mengikuti daftar di BRD', () => {
    it('§7 status intake proyek', () => {
      expect(sorted(E.ProjectsIntakeStatus)).toEqual(
        sorted([
          'lead_baru',
          'pemeriksaan',
          'menunggu_dok',
          'siap',
          'tidak_lanjut',
        ]),
      );
    });
    it('§8 status sampel produk (7)', () => {
      expect(sorted(E.ProductsSampleStatus)).toEqual(
        sorted([
          'belum',
          'pengembangan',
          'siap',
          'menunggu',
          'revisi',
          'disetujui',
          'batal',
        ]),
      );
    });
    it('§10 status Notifikasi BPOM (8)', () => {
      expect(sorted(E.BpomNotificationsStatus)).toEqual(
        sorted([
          'persiapan',
          'siap',
          'diajukan',
          'perbaikan',
          'menunggu_dok',
          'terbit',
          'tidak_lanjut',
          'khusus',
        ]),
      );
    });
    it('§14 status QC (5)', () => {
      expect(sorted(E.QcRecordsStatus)).toEqual(
        sorted(['menunggu', 'pemeriksaan', 'lulus', 'tidak_lulus', 'ulang']),
      );
    });
    it('§15 status invoice (7)', () => {
      expect(sorted(E.InvoicesStatus)).toEqual(
        sorted([
          'draft',
          'terbit',
          'menunggu',
          'sebagian',
          'lunas',
          'terlambat',
          'batal',
        ]),
      );
    });
    it('§17 status proyek (7)', () => {
      expect(sorted(E.ProjectsStatus)).toEqual(
        sorted([
          'aktif',
          'produksi',
          'menunggu_selesai',
          'selesai',
          'monitoring',
          'khusus',
          'diakhiri',
        ]),
      );
    });
    it('XIII.3 status approval (8)', () => {
      expect(sorted(E.ApprovalRequestsStatus)).toEqual(
        sorted([
          'draft',
          'diajukan',
          'menunggu_periksa',
          'menunggu_setuju',
          'disetujui',
          'ditolak',
          'revisi',
          'batal',
        ]),
      );
    });
    it('§22 status aktivitas: 7 dipilih pengguna; "Terlambat" dihitung sistem (kolom is_overdue), bukan status', () => {
      expect(sorted(E.TasksStatus)).toEqual(
        sorted([
          'belum',
          'proses',
          'menunggu_klien',
          'menunggu_internal',
          'revisi',
          'selesai',
          'batal',
        ]),
      );
      expect(E.TasksStatus).not.toContain('terlambat');
    });
    it('§6.5 jenis PO: Sekaligus, Induk, Parsial (+ PO BPOM, Desain, tambahan dari §9/§10/Dokumen)', () => {
      expect(E.PurchaseOrdersPoType).toEqual(
        expect.arrayContaining(['sekaligus', 'induk', 'parsial']),
      );
      expect(E.PurchaseOrdersPoType).toEqual(
        expect.arrayContaining(['bpom', 'desain', 'tambahan']),
      );
    });
    it('§34 PO dapat masuk "dalam pembatalan"; §15/§34 Deposit melewati "dalam pemeriksaan"', () => {
      expect(E.PurchaseOrdersStatus).toContain('dalam_pembatalan');
      expect(E.DepositsStatus).toContain('dalam_pemeriksaan');
    });
    it('§6.7 delapan jenis invoice', () => {
      expect(sorted(E.InvoiceRequestsInvoiceType)).toEqual(
        sorted([
          'deposit',
          'uang_muka',
          'pelunasan',
          'bpom',
          'stabilitas',
          'desain',
          'kirim',
          'reimburse',
        ]),
      );
    });
    it('§16 metode penyerahan: diambil klien atau dikirim', () => {
      expect(sorted(E.DeliveriesMethod)).toEqual(
        sorted(['diambil_klien', 'dikirim']),
      );
    });
    it('XIII.5C sepuluh transaksi persediaan (pakai bahan & kemasan dibedakan lewat jenis item lot)', () => {
      expect(E.InventoryTransactionsTxnType).toEqual(
        expect.arrayContaining([
          'masuk',
          'keluar',
          'pakai',
          'retur',
          'penyesuaian',
          'rusak',
          'kedaluwarsa',
          'pindah',
          'opname',
        ]),
      );
    });
  });

  describe('§19 tenggat kontraktual (12) + §20 + §21', () => {
    const EXPECTED: [string, number, string, string][] = [
      ['DL-01', 6, 'bulan', 'setelah'],
      ['DL-02', 30, 'hari_kerja', 'setelah'],
      ['DL-03', 30, 'hari_kerja', 'setelah'],
      ['DL-04', 7, 'hari_kerja', 'setelah'],
      ['DL-05', 7, 'hari_kalender', 'setelah'],
      ['DL-06', 30, 'hari_kalender', 'setelah'],
      ['DL-07', 180, 'hari_kalender', 'sebelum'],
      ['DL-08', 14, 'hari_kalender', 'setelah'],
      ['DL-09', 60, 'hari_kalender', 'setelah'],
      ['DL-10', 14, 'hari_kalender', 'setelah'],
      ['DL-11', 30, 'hari_kalender', 'setelah'],
      ['DL-12', 7, 'hari_kalender', 'sebelum'],
    ];
    it('angka, satuan, dan arah sesuai tabel BRD §19', async () => {
      const rows = await prisma.client.deadlineRule.findMany({
        where: { kind: 'kontraktual' },
        orderBy: { code: 'asc' },
      });
      expect(rows.map((r) => [r.code, r.amount, r.unit, r.direction])).toEqual(
        EXPECTED,
      );
    });
    it('§19 catatan: tiap aturan punya dasar peristiwa (bukan tanggal input) dan pemilik', async () => {
      const rows = await prisma.client.deadlineRule.findMany({
        where: { kind: 'kontraktual' },
      });
      expect(rows.every((r) => r.baseEvent && r.responsibleRoleId)).toBe(true);
      expect(rows.some((r) => /created|input|now/i.test(r.baseEvent))).toBe(
        false,
      );
    });
    it('XIII.4 SLA internal: 12 aturan, nonaktif dan tanpa angka sampai Perusahaan menetapkannya', async () => {
      const sla = await prisma.client.deadlineRule.findMany({
        where: { kind: 'sla' },
      });
      expect(sla).toHaveLength(12);
      expect(sla.every((r) => !r.isActive && r.amount === null)).toBe(true);
    });
    it('§21 jadwal pengingat default H-14, H-7, H-3, H-1, H, H+1, H+3, H+7', async () => {
      const r = await prisma.client.reminderSchedule.findMany({
        where: { ruleId: null },
        orderBy: { offsetDays: 'asc' },
      });
      expect(r.map((x) => x.offsetDays)).toEqual([-14, -7, -3, -1, 0, 1, 3, 7]);
      expect(r.find((x) => x.offsetDays === 1)!.level).toBe('terlambat');
      expect(
        r.filter((x) => x.offsetDays >= 3).every((x) => x.level === 'eskalasi'),
      ).toBe(true);
      expect(r.find((x) => x.offsetDays === 7)!.recipients).toContain(
        'direktur',
      );
    });
    it('§20 Hari Kerja = Senin–Jumat tanpa libur resmi; Hari Kalender = semua hari', async () => {
      const calc = await new HolidayCalendarService(
        prisma,
        new SettingsService(prisma),
      ).calculator();
      expect(calc.isWorkingDay(new Date('2026-08-15T00:00:00Z'))).toBe(false); // Sabtu
      expect(calc.isWorkingDay(new Date('2026-08-16T00:00:00Z'))).toBe(false); // Minggu
      expect(calc.isWorkingDay(new Date('2026-08-17T00:00:00Z'))).toBe(false); // libur resmi
      expect(calc.isWorkingDay(new Date('2026-08-18T00:00:00Z'))).toBe(true);
    });
    it('§21 contoh: pemberitahuan BPOM 10 Januari → deadline produksi pertama 10 Juli', async () => {
      const rule = await prisma.client.deadlineRule.findFirstOrThrow({
        where: { code: 'DL-01' },
      });
      const calc = await new HolidayCalendarService(
        prisma,
        new SettingsService(prisma),
      ).calculator();
      expect(
        calc
          .addMonths(new Date('2026-01-10T00:00:00Z'), rule.amount!)
          .toISOString()
          .slice(0, 10),
      ).toBe('2026-07-10');
    });
  });

  describe('konfigurasi bawaan dari BRD', () => {
    it('§23 sebelas penyebab keterlambatan; "Lainnya" wajib catatan', async () => {
      const r = await prisma.client.delayReason.findMany({
        orderBy: { id: 'asc' },
      });
      expect(r.map((x) => x.name)).toEqual([
        'Menunggu dokumen klien',
        'Menunggu persetujuan klien',
        'Menunggu pembayaran klien',
        'Menunggu persetujuan internal',
        'Kendala bahan baku',
        'Kendala produksi',
        'Kendala QC',
        'Kendala pengiriman',
        'Kendala regulator atau pihak eksternal',
        'Force Majeure',
        'Lainnya',
      ]);
      expect(r.filter((x) => x.requiresNote).map((x) => x.name)).toEqual([
        'Lainnya',
      ]);
      expect(new Set(r.map((x) => x.party))).toEqual(
        new Set(['klien', 'perusahaan', 'eksternal']),
      ); // Direktur melihat asal keterlambatan
    });
    it('§12 delapan prasyarat kesiapan produksi + kesiapan kemasan (notes meeting 12 Des 2026), dapat dikonfigurasi per template', async () => {
      const items = await prisma.client.checklistTemplateItem.findMany({
        where: { template: { code: 'PRODUKSI_STANDAR' } },
        orderBy: { sortNo: 'asc' },
      });
      expect(items.map((i) => i.label)).toEqual([
        'PO telah disetujui dan ditandatangani',
        'Notifikasi BPOM telah diterbitkan',
        'Sampel telah disetujui',
        'Dokumen produksi telah lengkap',
        'Bahan awal telah tersedia',
        'Uang muka produksi telah diterima',
        'Kemasan yang diperlukan telah tersedia',
        'Jadwal produksi telah ditetapkan',
        'Kemasan produk telah dipilih dan gambarnya tersedia', // tambahan di luar BRD §12
      ]);
      expect(
        await prisma.client.checklistTemplate.count({
          where: { code: 'PRODUKSI_STANDAR' },
        }),
      ).toBe(1);
    });
    it('angka bisnis (30% Deposit, 50% uang muka, ±10%) menjadi konfigurasi, bukan konstanta', async () => {
      const s = Object.fromEntries(
        (await prisma.client.systemSetting.findMany()).map((x) => [
          x.key,
          x.value,
        ]),
      );
      expect([
        s['po.default_deposit_pct'],
        s['po.default_dp_pct'],
        s['po.default_tolerance_pct'],
      ]).toEqual([30, 50, 10]);
    });
  });

  describe('§5 + §4 + XIV: matriks hak akses', () => {
    type Perm = { role: string; module: string; action: string; scope: string };
    let perms: Perm[];
    beforeAll(async () => {
      // aksi `menu` hanya penanda tampilan sidebar, bukan izin data
      const rows = await prisma.client.rolePermission.findMany({
        where: { action: { not: 'menu' } },
        include: { role: true },
      });
      perms = rows.map((r) => ({
        role: r.role.code,
        module: r.module,
        action: r.action,
        scope: r.scope,
      }));
    });
    const has = (role: string, module: string, action: string) =>
      perms.some(
        (p) => p.role === role && p.module === module && p.action === action,
      );
    const actions = (role: string, module: string) =>
      sorted(
        perms
          .filter((p) => p.role === role && p.module === module)
          .map((p) => p.action),
      );
    const modulesWith = (role: string, action: string) =>
      sorted([
        ...new Set(
          perms
            .filter((p) => p.role === role && p.action === action)
            .map((p) => p.module),
        ),
      ]);

    it('enam peran: empat pengawasan + PIC Teknis dan Finance sebagai akun pelaksana (XIV.8)', async () => {
      const roles = await prisma.client.role.findMany();
      expect(sorted(roles.map((r) => r.code))).toEqual(
        sorted(['DIR', 'CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE']),
      );
    });
    it('§4B CS tidak pernah menyetujui, dan tidak memverifikasi PO/Perjanjian (BR-20)', () => {
      expect(modulesWith('CS', 'approve')).toEqual([]);
      expect(has('CS', 'purchase_orders', 'verify')).toBe(false);
      expect(has('CS', 'projects_agreements', 'verify')).toBe(false);
      expect(actions('CS', 'clients')).toEqual(['manage', 'view']); // Kelola (BRD §5)
    });
    it('§4D Manager Operasional tidak mengelola nilai PO, ketentuan Deposit, atau klausul perjanjian', () => {
      expect(has('OPS', 'purchase_orders', 'manage')).toBe(false);
      expect(has('OPS', 'deposits_reconciliation', 'manage')).toBe(false);
      expect(has('OPS', 'projects_agreements', 'manage')).toBe(false);
      expect(
        has('OPS', 'production', 'manage') &&
          has('OPS', 'qc', 'manage') &&
          has('OPS', 'inventory', 'manage'),
      ).toBe(true);
    });
    // Keputusan produk (menyimpang dari BRD §5 yang memberi Lihat): peran selain Direktur tidak diberi modul yang hanya
    // bisa dilihat tanpa aksi apa pun. Pengecualian: rujukan yang dibutuhkan alur kerja (Legal membaca klien/produk
    // saat membuat proyek/perjanjian; Ops membaca klien/proyek saat menunjuk PIC Teknis).
    it('§4C Legal mengelola perjanjian/legal, dan tidak diberi produksi, QC, persediaan, penyerahan (hanya lihat tanpa aksi)', () => {
      expect(has('LEGAL', 'projects_agreements', 'manage')).toBe(true);
      expect(has('LEGAL', 'termination_letters', 'manage')).toBe(true);
      for (const m of ['production', 'qc', 'inventory', 'delivery'])
        expect(actions('LEGAL', m)).toEqual([]);
    });
    it('§5 Persediaan: Manager Operasional Kelola, Direktur Lihat + Setujui; CS, Legal, PIC, Finance tanpa akses', () => {
      for (const r of ['CS', 'LEGAL', 'PIC_TEKNIS', 'FINANCE'])
        expect(actions(r, 'inventory')).toEqual([]);
      // Asumsi (BRD XV.1: matriks approval persediaan belum diputuskan): Direktur Lihat + Setujui untuk Purchase Request
      // dan selisih stock opname; tidak mengelola (tidak membuat/mengubah stok).
      expect(actions('DIR', 'inventory')).toEqual(['approve', 'view']);
      expect(has('DIR', 'inventory', 'manage')).toBe(false);
      expect(has('OPS', 'inventory', 'manage')).toBe(true);
    });
    it('tidak ada peran selain Direktur yang memegang modul hanya-lihat, kecuali dashboard/laporan/komunikasi dan rujukan yang diizinkan', () => {
      const ALLOWED = new Set([
        'dashboard',
        'reports',
        'communications',
        'clients:LEGAL',
        'products:LEGAL',
        'clients:OPS',
        'projects_agreements:OPS',
        'projects_agreements:CS',
      ]);
      const roles = [...new Set(perms.map((p) => p.role))].filter(
        (r) => r !== 'DIR',
      );
      const viewOnly: string[] = [];
      for (const r of roles)
        for (const m of new Set(
          perms.filter((p) => p.role === r).map((p) => p.module),
        )) {
          const acts = actions(r, m);
          if (
            acts.length &&
            acts.every((a) => a === 'view') &&
            !ALLOWED.has(m) &&
            !ALLOWED.has(`${m}:${r}`)
          )
            viewOnly.push(`${r}:${m}`);
        }
      expect(viewOnly).toEqual([]);
    });
    it('setiap modul yang tampil di menu sebuah peran punya izin data untuk peran itu (tidak ada menu tanpa akses)', async () => {
      const menus = await prisma.client.rolePermission.findMany({
        where: { action: 'menu' },
        include: { role: true },
      });
      expect(menus.length).toBeGreaterThan(40);
      const orphan = menus
        .filter((m) => actions(m.role.code, m.module).length === 0)
        .map((m) => `${m.role.code}:${m.module}`);
      expect(orphan).toEqual([]);
    });
    it('§4A Direktur: menyetujui PO/Perjanjian/Deposit/Surat; mengelola hanya dashboard, tugas, dan pengguna', () => {
      for (const m of [
        'purchase_orders',
        'projects_agreements',
        'deposits_reconciliation',
        'termination_letters',
      ])
        expect(has('DIR', m, 'approve')).toBe(true);
      expect(modulesWith('DIR', 'manage')).toEqual(
        sorted(['dashboard', 'tasks_deadlines', 'users_config']),
      );
    });
    it('§4A Direktur melihat riwayat aktivitas seluruh pengguna; peran lain tidak punya log global', () => {
      expect(actions('DIR', 'activity_logs')).toEqual(['view']);
      for (const r of ['CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE'])
        expect(actions(r, 'activity_logs')).toEqual([]);
    });
    it('XIII.2 Finance: kelola invoice/pembayaran/Deposit; tanpa akses produksi, QC, BPOM', () => {
      expect(has('FINANCE', 'invoices_payments', 'manage')).toBe(true);
      expect(has('FINANCE', 'deposits_reconciliation', 'manage')).toBe(true);
      for (const m of ['production', 'qc', 'bpom', 'products'])
        expect(actions('FINANCE', m)).toEqual([]);
    });
    it('XIII.1 PIC Teknis: akses terbatas pada tugas yang ditunjuk (scope assigned), tanpa verifikasi/persetujuan', () => {
      expect(modulesWith('PIC_TEKNIS', 'approve')).toEqual([]);
      expect(modulesWith('PIC_TEKNIS', 'verify')).toEqual([]);
      const nonAssigned = perms.filter(
        (p) =>
          p.role === 'PIC_TEKNIS' &&
          p.scope !== 'assigned' &&
          p.action !== 'submit' &&
          !(p.action === 'view' && p.scope === 'own'), // pengusul melihat usulannya sendiri
      );
      expect(nonAssigned).toEqual([]);
    });
    it('XIII.1 Manager Operasional dapat mendelegasikan tugas ke PIC Teknis', () => {
      expect(has('OPS', 'tasks_deadlines', 'delegate')).toBe(true);
    });
    it('XIII.7 tidak ada peran/akses klien (tidak ada Client Portal)', async () => {
      expect(
        await prisma.client.role.count({
          where: { code: { contains: 'CLIENT' } },
        }),
      ).toBe(0);
    });
  });

  describe('§31–§33 struktur data: satu klien banyak produk, satu produk banyak PO/Batch', () => {
    it('Skenario 1: tiga produk dengan nomor & tanggal BPOM masing-masing, tidak tercampur', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT ABC',
          entityType: 'badan_usaha',
        },
      });
      const products = await Promise.all(
        ['A', 'B', 'C'].map((n) =>
          prisma.raw.product.create({
            data: {
              productCode: uniq('P'),
              clientId: client.id,
              name: `Produk ${n}`,
            },
          }),
        ),
      );
      const notices = ['2026-01-10', '2026-02-15', '2026-03-20'];
      await Promise.all(
        products.map((p, i) =>
          prisma.raw.bpomNotification.create({
            data: {
              productId: p.id,
              notificationNo: uniq('NA'),
              noticeDate: new Date(notices[i]),
              issuedDate: new Date('2026-01-01'),
              status: 'terbit',
            },
          }),
        ),
      );
      for (const [i, p] of products.entries()) {
        const rows = await prisma.client.bpomNotification.findMany({
          where: { productId: p.id },
        });
        expect(rows).toHaveLength(1);
        expect(rows[0].noticeDate!.toISOString().slice(0, 10)).toBe(notices[i]); // tanggal pemberitahuan ≠ tanggal terbit (§10)
        expect(rows[0].issuedDate!.toISOString().slice(0, 10)).toBe(
          '2026-01-01',
        );
      }
      expect(
        await prisma.client.product.count({ where: { clientId: client.id } }),
      ).toBe(3);
    });

    it('§32 satu PO berisi banyak produk, masing-masing dengan qty, harga, jadwal, status sendiri; PO Parsial tertaut Induk', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT PO',
          entityType: 'badan_usaha',
        },
      });
      const [a, b, c] = await Promise.all(
        ['A', 'B', 'C'].map((n) =>
          prisma.raw.product.create({
            data: { productCode: uniq('P'), clientId: client.id, name: n },
          }),
        ),
      );
      const po = await prisma.raw.purchaseOrder.create({
        data: {
          poNo: uniq('PO'),
          poType: 'sekaligus',
          clientId: client.id,
          totalValue: '100000000.00',
        },
      });
      const mk = (productId: bigint, qty: string, price: string, day: string) =>
        prisma.raw.purchaseOrderItem.create({
          data: {
            poId: po.id,
            productId,
            qtyOrdered: qty,
            uom: 'pcs',
            unitPrice: price,
            subtotal: String(Number(qty) * Number(price)),
            plannedProductionDate: new Date(day),
            plannedDeliveryDate: new Date('2026-12-01'),
          },
        });
      await mk(a.id, '5000', '10000', '2026-09-01');
      await mk(b.id, '3000', '12000', '2026-09-15');
      await mk(c.id, '2000', '8000', '2026-10-01');
      const items = await prisma.client.purchaseOrderItem.findMany({
        where: { poId: po.id },
        orderBy: { id: 'asc' },
      });
      expect(items.map((i) => i.qtyOrdered.toString())).toEqual([
        '5000',
        '3000',
        '2000',
      ]);
      expect(items.every((i) => i.status === 'menunggu')).toBe(true);
      expect(items.every((i) => i.tolerancePct.toString() === '10')).toBe(true); // ±10% (§13)
    });

    it('§13 lebih dari satu Batch untuk satu produk dan satu PO; PO baru berstatus draft dan tidak beku', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT Batch',
          entityType: 'badan_usaha',
        },
      });
      const product = await prisma.raw.product.create({
        data: { productCode: uniq('P'), clientId: client.id, name: 'P' },
      });
      const po = await prisma.raw.purchaseOrder.create({
        data: { poNo: uniq('PO'), clientId: client.id, totalValue: '1' },
      });
      expect(po.status).toBe('draft');
      expect(po.frozen).toBe(false);
      const item = await prisma.raw.purchaseOrderItem.create({
        data: {
          poId: po.id,
          productId: product.id,
          qtyOrdered: '10',
          uom: 'pcs',
        },
      });
      const rec = await prisma.raw.productionRecord.create({
        data: { poItemId: item.id },
      });
      for (const q of ['4', '6'])
        await prisma.raw.productionBatch.create({
          data: {
            batchNo: uniq('B'),
            productionRecordId: rec.id,
            productId: product.id,
            qtyPlanned: q,
          },
        });
      expect(
        await prisma.client.productionBatch.count({
          where: { productionRecordId: rec.id },
        }),
      ).toBe(2);
    });

    it('§34 PO Induk dapat dibekukan (frozen) dan masuk dalam_pembatalan; DB menerima nilai-nilai itu', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT Batal',
          entityType: 'badan_usaha',
        },
      });
      const po = await prisma.raw.purchaseOrder.create({
        data: {
          poNo: uniq('PO'),
          poType: 'induk',
          clientId: client.id,
          totalValue: '1',
          status: 'aktif',
        },
      });
      const upd = await prisma.raw.purchaseOrder.update({
        where: { id: po.id },
        data: { frozen: true, status: 'dalam_pembatalan' },
      });
      expect(upd).toMatchObject({ frozen: true, status: 'dalam_pembatalan' });
    });

    it('§15/§34 Deposit dapat berstatus dalam_pemeriksaan; nilai status ngawur tetap ditolak', async () => {
      const client = await prisma.raw.client.create({
        data: {
          clientCode: uniq('C'),
          legalName: 'PT Dep',
          entityType: 'badan_usaha',
        },
      });
      const po = await prisma.raw.purchaseOrder.create({
        data: {
          poNo: uniq('PO'),
          poType: 'induk',
          clientId: client.id,
          totalValue: '200000000',
        },
      });
      const dep = await prisma.raw.deposit.create({
        data: {
          masterPoId: po.id,
          amount: '60000000.00',
          status: 'dalam_pemeriksaan',
        },
      });
      expect(dep.status).toBe('dalam_pemeriksaan');
      await expect(
        prisma.raw.deposit.update({
          where: { id: dep.id },
          data: { status: 'otomatis_hak_perusahaan' },
        }),
      ).rejects.toThrow(/ck_deposits_status/);
    });

    it('§33 simulasi: Deposit 30% dari Rp200.000.000 = Rp60.000.000 disimpan di tabel terpisah dari pembayaran tahap', async () => {
      const cols = await prisma.raw.$queryRawUnsafe<{ table_name: string }[]>(
        `SELECT table_name FROM information_schema.columns WHERE column_name = 'master_po_id'`,
      );
      expect(cols.map((c) => c.table_name)).toEqual(
        expect.arrayContaining(['deposits']),
      );
      const total = 200_000_000;
      const settings = (
        await prisma.client.systemSetting.findUniqueOrThrow({
          where: { key: 'po.default_deposit_pct' },
        })
      ).value as number;
      expect((total * settings) / 100).toBe(60_000_000);
    });
  });
});
