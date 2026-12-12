import type { FilterDef, ReportDef } from './reports.types';

const opt = (pairs: [string, string][]) =>
  pairs.map(([value, label]) => ({ value, label }));

const FROM: FilterDef = { key: 'from', label: 'Dari tanggal', type: 'date' };
const TO: FilterDef = { key: 'to', label: 'Sampai tanggal', type: 'date' };
const PIC: FilterDef = { key: 'picUserId', label: 'PIC', type: 'user' };

export const RAW_TABLES = [
  'clients',
  'products',
  'projects',
  'agreements',
  'bpom_notifications',
  'purchase_orders',
  'purchase_order_items',
  'tasks',
  'deadlines',
] as const;
export type RawTable = (typeof RAW_TABLES)[number];

/**
 * Laporan yang datanya sudah ada di aplikasi. Hak akses per laporan mengikuti kolom "Pengguna" di PRD (Laporan dan ekspor).
 * "Direktur, semua fungsi untuk bagiannya" (RP-01): peran selain Direktur dan Ops hanya melihat tugas miliknya sendiri.
 */
export const REPORTS: ReportDef[] = [
  {
    code: 'RP-01',
    name: 'Keterlambatan',
    description:
      'Tugas terlambat atau sedang menunggu, lengkap dengan penyebab, pihak penyebab, dan lama keterlambatan. Peran selain Direktur dan Operasional hanya melihat tugasnya sendiri.',
    roles: ['DIR', 'CS', 'LEGAL', 'OPS', 'FINANCE'],
    filters: [
      FROM,
      TO,
      PIC,
      {
        key: 'party',
        label: 'Pihak penyebab',
        type: 'select',
        options: opt([
          ['klien', 'Klien'],
          ['perusahaan', 'Perusahaan'],
          ['eksternal', 'Eksternal'],
          ['belum', 'Belum dicatat'],
        ]),
      },
    ],
  },
  {
    code: 'RP-02',
    name: 'Kinerja per PIC',
    description:
      'Per PIC: tugas selesai tepat waktu, selesai terlambat, dan beban yang masih berjalan.',
    roles: ['DIR'],
    filters: [FROM, TO],
  },
  {
    code: 'RP-03',
    name: 'Status proyek dan produk',
    description:
      'Posisi tiap produk: sampel, BPOM, proyek, dan PO yang memuatnya.',
    roles: ['DIR', 'CS'],
    filters: [
      { key: 'clientId', label: 'Klien', type: 'client' },
      {
        key: 'status',
        label: 'Status sampel',
        type: 'select',
        options: opt([
          ['belum', 'Belum dimulai'],
          ['pengembangan', 'Dalam pengembangan'],
          ['siap', 'Sampel siap'],
          ['menunggu', 'Menunggu tanggapan klien'],
          ['disetujui', 'Disetujui'],
          ['revisi', 'Perlu revisi'],
          ['batal', 'Dibatalkan'],
        ]),
      },
    ],
  },
  {
    code: 'RP-04',
    name: 'Deadline kontraktual',
    description:
      'Deadline berjalan dan terlewat beserta pasal sumber, tanggal peristiwa, dan sisa hari.',
    roles: ['DIR', 'LEGAL'],
    filters: [
      FROM,
      TO,
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: opt([
          ['berjalan', 'Berjalan'],
          ['terlewat', 'Terlewat'],
          ['terpenuhi', 'Terpenuhi'],
          ['dibatalkan', 'Dibatalkan'],
        ]),
      },
    ],
  },
  {
    code: 'RP-05',
    name: 'Keuangan operasional',
    description:
      'Per invoice: nilai PO, nilai invoice, pembayaran terverifikasi, sisa tagihan, dan aging piutang. Draft dan invoice batal tidak dihitung. CS hanya melihat invoice miliknya.',
    roles: ['DIR', 'FINANCE', 'CS'],
    filters: [
      FROM,
      TO,
      { key: 'clientId', label: 'Klien', type: 'client' },
      {
        key: 'status',
        label: 'Status invoice',
        type: 'select',
        options: opt([
          ['terbit', 'Terbit'],
          ['menunggu', 'Menunggu pembayaran'],
          ['sebagian', 'Dibayar sebagian'],
          ['lunas', 'Lunas'],
          ['terlambat', 'Terlambat'],
        ]),
      },
    ],
  },
  {
    code: 'RP-06',
    name: 'Deposit',
    description:
      'Deposit per klien: nilai, status, apakah masih dikuasai perusahaan, dan jatuh tempo pengembalian. Tanggal dan batas dihitung sistem, bukan diisi manual.',
    roles: ['DIR', 'FINANCE', 'LEGAL'],
    filters: [
      { key: 'clientId', label: 'Klien', type: 'client' },
      {
        key: 'status',
        label: 'Status Deposit',
        type: 'select',
        options: opt([
          ['ditagih', 'Ditagih'],
          ['diterima', 'Diterima'],
          ['ditahan', 'Ditahan'],
          ['dalam_pemeriksaan', 'Dalam pemeriksaan'],
          ['siap_kembali', 'Siap dikembalikan'],
          ['dikembalikan', 'Dikembalikan'],
          ['hak_perusahaan', 'Hak perusahaan'],
          ['penyelesaian_lain', 'Penyelesaian lain'],
        ]),
      },
    ],
  },
  {
    code: 'RP-07',
    name: 'Produksi dan penyelesaian',
    description:
      'Per Batch: qty rencana vs aktual, hasil QC terakhir, dan sisa komitmen PO Induk untuk item Parsial.',
    roles: ['DIR', 'OPS'],
    filters: [
      FROM,
      TO,
      { key: 'clientId', label: 'Klien', type: 'client' },
      {
        key: 'status',
        label: 'Status Batch',
        type: 'select',
        options: opt([
          ['menunggu', 'Menunggu'],
          ['produksi', 'Dalam produksi'],
          ['tertunda', 'Tertunda'],
          ['selesai', 'Selesai produksi'],
          ['menunggu_qc', 'Menunggu QC'],
          ['lulus', 'Lulus QC'],
          ['gagal', 'Gagal QC'],
        ]),
      },
    ],
  },
  {
    code: 'RP-08',
    name: 'Persediaan',
    description:
      'Tampilan "Stok per lot": saldo, teralokasi, tersedia, status mutu, dan kedaluwarsa (termasuk kemasan khusus klien yang belum terpakai). Tampilan "Hasil opname": selisih hitungan terhadap sistem per lot. Filter Status: mutu lot (tampilan lot) atau status opname.',
    roles: ['DIR', 'OPS'],
    filters: [
      {
        key: 'view',
        label: 'Tampilan',
        type: 'select',
        options: opt([
          ['lot', 'Stok per lot'],
          ['opname', 'Hasil opname'],
        ]),
      },
      {
        key: 'itemType',
        label: 'Jenis barang',
        type: 'select',
        options: opt([
          ['raw_material', 'Bahan baku'],
          ['packaging', 'Kemasan'],
          ['packaging_client', 'Kemasan khusus klien'],
        ]),
      },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: opt([
          ['karantina', 'Lot: karantina'],
          ['lulus', 'Lot: lulus'],
          ['ditolak', 'Lot: ditolak'],
          ['kedaluwarsa', 'Lot: kedaluwarsa'],
          ['draft', 'Opname: draft'],
          ['dihitung', 'Opname: dihitung'],
          ['disetujui', 'Opname: disetujui'],
        ]),
      },
    ],
  },
  {
    code: 'RP-09',
    name: 'Komplain',
    description:
      'Per tiket: klien, PO, Batch, jenis, apakah dalam batas klaim, dan waktu penyelesaian (hari sejak dilaporkan; tiket terbuka dihitung sampai hari ini).',
    roles: ['DIR', 'CS', 'OPS'],
    filters: [
      FROM,
      TO,
      { key: 'clientId', label: 'Klien', type: 'client' },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: opt([
          ['baru', 'Baru'],
          ['investigasi', 'Investigasi'],
          ['menunggu_klien', 'Menunggu klien'],
          ['selesai', 'Selesai'],
          ['ditolak', 'Ditolak'],
        ]),
      },
    ],
  },
  {
    code: 'RP-10',
    name: 'Ekspor data mentah',
    description:
      'Seluruh kolom satu tabel inti untuk audit atau analisis di luar aplikasi. Setiap ekspor dicatat di riwayat aktivitas.',
    roles: ['DIR'],
    filters: [
      {
        key: 'table',
        label: 'Tabel',
        type: 'select',
        options: opt([
          ['clients', 'Klien'],
          ['products', 'Produk'],
          ['projects', 'Proyek'],
          ['agreements', 'Perjanjian'],
          ['bpom_notifications', 'Notifikasi BPOM'],
          ['purchase_orders', 'Purchase Order'],
          ['purchase_order_items', 'Item Purchase Order'],
          ['tasks', 'Tugas'],
          ['deadlines', 'Deadline'],
        ]),
      },
    ],
  },
];

/** Laporan yang belum dibangun (modulnya sudah ada). Ditampilkan agar jelas bukan terlewat. */
export const PENDING_REPORTS: { code: string; name: string; needs: string }[] =
  [];
