/**
 * Seed (BE spec §4.4). Idempotent: aman dijalankan ulang.
 * Nilai bisnis yang belum diputuskan perusahaan sengaja menjadi data konfigurasi di sini, bukan konstanta di kode.
 * Admin awal dibuat hanya bila SEED_ADMIN_EMAIL dan SEED_ADMIN_PASSWORD di-set.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// ───────────── Peran & matriks hak akses (Desain §Peran dan matriks hak akses) ─────────────
const ROLES = [
  { code: 'DIR', name: 'Direktur', userKind: 'pengawasan' },
  { code: 'CS', name: 'Customer Service', userKind: 'pengawasan' },
  { code: 'LEGAL', name: 'Legal', userKind: 'pengawasan' },
  { code: 'OPS', name: 'Manager Operasional', userKind: 'pengawasan' },
  { code: 'PIC_TEKNIS', name: 'PIC Teknis', userKind: 'pelaksana' },
  { code: 'FINANCE', name: 'Finance', userKind: 'pelaksana' },
] as const;
const ROLE_ORDER = ['DIR', 'CS', 'LEGAL', 'OPS', 'PIC_TEKNIS', 'FINANCE'];

/**
 * Sel: K=Kelola, L=Lihat, L*=Lihat terbatas (assigned), S=Setujui, V=Verifikasi, U=Usulkan,
 * D=delegasi, K*=kelola terbatas (assigned), "-"=tanpa akses. Digabung dengan "+".
 * Urutan kolom: DIR, CS, LEGAL, OPS, PIC_TEKNIS, FINANCE.
 */
/**
 * Aturan matriks: peran selain Direktur tidak diberi modul yang hanya bisa dilihat tanpa aksi apa pun (tanpa kelola,
 * verifikasi, setujui, atau usulkan). Dashboard, Laporan, dan Komunikasi tetap karena memang modul keluaran/pantauan.
 * Direktur tetap L pada modul pengawasan.
 */
const MATRIX: Record<string, string[]> = {
  dashboard: ['K', 'L*', 'L*', 'L*', 'L*', 'L*'],
  clients: ['L', 'K', 'L', 'L', '-', '-'], // Legal dan Ops: rujukan klien saat membuat proyek/perjanjian dan menunjuk PIC tugas (menunya tidak ditampilkan)
  products: ['L', 'K', 'L', 'K', 'K*', '-'], // Legal: rujukan produk saat menautkan ke proyek
  projects_agreements: ['S', 'L*', 'K', 'L', '-', '-'], // CS: hanya proyek yang ditugaskan; Ops menunjuk PIC Teknis pada proyek apa pun
  bpom: ['L', 'K', 'V', 'K', 'K*', '-'],
  purchase_orders: ['S', 'K', 'V', 'V+S', '-', '-'],
  approvals: ['S', 'U', 'V', 'U+V+S', 'U', 'V'],
  production: ['L', '-', '-', 'K', 'K*', '-'],
  inventory: ['L+S', '-', '-', 'K', '-', '-'], // Peran selain Direktur/Ops tanpa aksi pada persediaan tidak diberi akses. Direktur menyetujui PR dan selisih opname (asumsi, matriks approval persediaan belum diputuskan)
  qc: ['L', '-', '-', 'K', 'K*', '-'],
  invoices_payments: ['L+S', 'U', '-', 'V', '-', 'K'],
  deposits_reconciliation: ['S', 'K', 'V', 'V+S', '-', 'K'],
  delivery: ['L', 'K', '-', 'K', '-', '-'],
  documents: ['L', 'K', 'K', 'K', 'K*', 'K'],
  // BRD v1.0 §4A: Direktur menetapkan/mengubah PIC (D). Manager Ops juga D (menunjuk PIC Teknis).
  tasks_deadlines: ['K+D', 'K*', 'K*', 'K+D', 'K*', 'K*'],
  communications: ['L', 'K', 'L*', 'L*', '-', '-'],
  complaints: ['L', 'K', '-', 'K', '-', '-'],
  termination_letters: ['S', 'U', 'K', '-', '-', '-'], // CS: koordinasi; Ops: memberi informasi
  reports: ['L', 'L*', 'L*', 'L*', '-', 'L*'], // "terkait klien/legal/operasional/keuangan" → scope assigned (asumsi)
  users_config: ['K', '-', '-', 'K*', '-', '-'], // Ops: hanya menunjuk PIC Teknis
  // BRD §4A: Direktur melihat riwayat aktivitas seluruh pengguna. Peran lain melihat riwayat per entitas (tab Riwayat), bukan log global.
  activity_logs: ['L', '-', '-', '-', '-', '-'],
};

/**
 * Menu per peran (RBAC menu): modul yang tampil di sidebar. Terpisah dari izin data karena peran boleh MEMBACA modul
 * lain untuk pencarian/rujukan (mis. Legal membaca klien saat membuat perjanjian) tanpa menu itu perlu muncul.
 * Disimpan sebagai `role_permissions` aksi `menu` dan diubah Direktur di Pengaturan, Hak Akses Modul.
 */
const MENU: Record<string, string[]> = {
  DIR: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'clients',
    'products',
    'projects_agreements',
    'bpom',
    'purchase_orders',
    'communications',
    'complaints',
    'termination_letters',
    'production',
    'delivery',
    'inventory',
    'invoices_payments',
    'deposits_reconciliation',
    'reports',
    'documents',
    'users_config',
  ],
  CS: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'clients',
    'products',
    'bpom',
    'purchase_orders',
    'communications',
    'complaints',
    'termination_letters',
    'delivery',
    'invoices_payments',
    'deposits_reconciliation',
    'reports',
    'documents',
  ],
  LEGAL: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'projects_agreements',
    'bpom',
    'purchase_orders',
    'communications',
    'termination_letters',
    'deposits_reconciliation',
    'reports',
    'documents',
  ],
  OPS: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'products',
    'bpom',
    'purchase_orders',
    'communications',
    'complaints',
    'production',
    'delivery',
    'inventory',
    'invoices_payments',
    'deposits_reconciliation',
    'reports',
    'documents',
    'users_config',
  ],
  PIC_TEKNIS: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'products',
    'bpom',
    'production',
    'documents',
  ],
  FINANCE: [
    'dashboard',
    'approvals',
    'tasks_deadlines',
    'invoices_payments',
    'deposits_reconciliation',
    'reports',
    'documents',
  ],
};
const ACTION: Record<string, string> = {
  K: 'manage',
  L: 'view',
  S: 'approve',
  V: 'verify',
  U: 'submit',
  D: 'delegate',
};

function permissionsFor(cell: string): { action: string; scope: string }[] {
  if (cell === '-') return [];
  const out: { action: string; scope: string }[] = [];
  for (const tok of cell.split('+')) {
    const scope = tok.endsWith('*') ? 'assigned' : 'all';
    const key = tok.replace('*', '');
    out.push({ action: ACTION[key], scope });
    // Kelola/Setujui/Verifikasi/Usulkan mencakup Lihat: yang menyetujui atau memeriksa harus bisa melihat recordnya.
    // Pengusul (U) hanya melihat usulannya sendiri; penyetuju/pemeriksa (S/V) melihat semua yang perlu diputuskan.
    if (key === 'U') out.push({ action: 'view', scope: 'own' });
    else if (key !== 'L') out.push({ action: 'view', scope });
  }
  // dedup (mis. 'L+S' menghasilkan view dua kali)
  return out.filter(
    (p, i) =>
      out.findIndex((q) => q.action === p.action && q.scope === p.scope) === i,
  );
}

// ───────────── Deadline kontraktual DL-01..DL-12 (PRD) ─────────────
const CONTRACTUAL = [
  {
    code: 'DL-01',
    name: 'Produksi pertama',
    base_event: 'bpom_notice_date',
    direction: 'setelah',
    amount: 6,
    unit: 'bulan',
    role: 'LEGAL',
  },
  {
    code: 'DL-02',
    name: 'Selesai Produksi Sekaligus',
    base_event: 'production_prerequisites_complete',
    direction: 'setelah',
    amount: 30,
    unit: 'hari_kerja',
    role: 'OPS',
  },
  {
    code: 'DL-03',
    name: 'Selesai tahap Produksi Parsial',
    base_event: 'stage_prerequisites_complete',
    direction: 'setelah',
    amount: 30,
    unit: 'hari_kerja',
    role: 'OPS',
  },
  {
    code: 'DL-04',
    name: 'Pengembalian Deposit',
    base_event: 'commitment_completed_and_invoices_paid',
    direction: 'setelah',
    amount: 7,
    unit: 'hari_kerja',
    role: 'FINANCE',
  },
  {
    code: 'DL-05',
    name: 'Klaim cacat terlihat / kurang qty',
    base_event: 'handover_received_date',
    direction: 'setelah',
    amount: 7,
    unit: 'hari_kalender',
    role: 'CS',
  },
  {
    code: 'DL-06',
    name: 'Instruksi sisa kemasan khusus',
    base_event: 'post_termination_inventory_date',
    direction: 'setelah',
    amount: 30,
    unit: 'hari_kalender',
    role: 'CS',
  },
  {
    code: 'DL-07',
    name: 'Pemberitahuan pengakhiran',
    base_event: 'termination_effective_date',
    direction: 'sebelum',
    amount: 180,
    unit: 'hari_kalender',
    role: 'LEGAL',
  },
  {
    code: 'DL-08',
    name: 'Pemberitahuan Force Majeure',
    base_event: 'force_majeure_occurred_date',
    direction: 'setelah',
    amount: 14,
    unit: 'hari_kalender',
    role: 'LEGAL',
  },
  // DL-09 adalah pemicu hak pengakhiran (>60 hari), bukan tenggat: nonaktif agar engine tidak membuat due_date darinya.
  {
    code: 'DL-09',
    name: 'Hak pengakhiran karena Force Majeure berkepanjangan (pemicu, bukan tenggat)',
    base_event: 'force_majeure_ongoing_start',
    direction: 'setelah',
    amount: 60,
    unit: 'hari_kalender',
    role: 'LEGAL',
    active: false,
  },
  {
    code: 'DL-10',
    name: 'Perbaikan kelalaian setelah teguran',
    base_event: 'warning_letter_received_date',
    direction: 'setelah',
    amount: 14,
    unit: 'hari_kalender',
    role: 'LEGAL',
  },
  {
    code: 'DL-11',
    name: 'Musyawarah perselisihan',
    base_event: 'dispute_negotiation_start_date',
    direction: 'setelah',
    amount: 30,
    unit: 'hari_kalender',
    role: 'LEGAL',
  },
  {
    code: 'DL-12',
    name: 'Pemberitahuan perubahan alamat',
    base_event: 'address_change_effective_date',
    direction: 'sebelum',
    amount: 7,
    unit: 'hari_kalender',
    role: 'LEGAL',
  },
];

// 12 SLA internal (BRD XV.2): nonaktif, tanpa angka, sampai perusahaan mengisi.
const SLA = [
  ['SLA-01', 'Pemeriksaan dokumen klien', 'client_documents_complete_date'],
  ['SLA-02', 'Pengembangan formula', 'product_brief_complete_date'],
  ['SLA-03', 'Pembuatan sampel', 'formula_approved_for_work_date'],
  ['SLA-04', 'Pengiriman sampel', 'sample_ready_date'],
  [
    'SLA-05',
    'Tindak lanjut persetujuan sampel',
    'sample_received_by_client_date',
  ],
  ['SLA-06', 'Revisi sampel', 'revision_instruction_complete_date'],
  ['SLA-07', 'Pembuatan desain kemasan', 'design_spec_complete_date'],
  ['SLA-08', 'Pemeriksaan desain', 'design_received_for_review_date'],
  ['SLA-09', 'Pengadaan bahan baku', 'purchase_request_approved_date'],
  ['SLA-10', 'Pengadaan kemasan', 'spec_and_design_approved_date'],
  ['SLA-11', 'Tindak lanjut klien', 'communication_sent_date'],
  ['SLA-12', 'Pemeriksaan invoice', 'invoice_request_received_date'],
];

// Jadwal pengingat bawaan (PRD): rule_id NULL = default global, bisa ditimpa per aturan.
const REMINDERS = [
  { offset_days: -14, level: 'pengingat', recipients: 'pic' },
  { offset_days: -7, level: 'pengingat', recipients: 'pic' },
  { offset_days: -3, level: 'pengingat', recipients: 'pic' },
  { offset_days: -1, level: 'peringatan', recipients: 'pic' },
  { offset_days: 0, level: 'peringatan', recipients: 'pic,atasan' },
  { offset_days: 1, level: 'terlambat', recipients: 'pic,atasan' },
  { offset_days: 3, level: 'eskalasi', recipients: 'atasan,direktur' },
  { offset_days: 7, level: 'eskalasi', recipients: 'direktur' },
];

// BRD §23
const DELAY_REASONS: [string, string, boolean][] = [
  ['Menunggu dokumen klien', 'klien', false],
  ['Menunggu persetujuan klien', 'klien', false],
  ['Menunggu pembayaran klien', 'klien', false],
  ['Menunggu persetujuan internal', 'perusahaan', false],
  ['Kendala bahan baku', 'perusahaan', false],
  ['Kendala produksi', 'perusahaan', false],
  ['Kendala QC', 'perusahaan', false],
  ['Kendala pengiriman', 'perusahaan', false],
  ['Kendala regulator atau pihak eksternal', 'eksternal', false],
  ['Force Majeure', 'eksternal', false],
  ['Lainnya', 'perusahaan', true],
];

// BRD §12: 8 prasyarat produksi + kesiapan kemasan (notes meeting 12 Des 2026)
const CHECKLIST: {
  code: string;
  label: string;
  auto: string | null;
  evidence: boolean;
}[] = [
  {
    code: 'po_signed',
    label: 'PO telah disetujui dan ditandatangani',
    auto: 'po.activated',
    evidence: true,
  },
  {
    code: 'bpom_issued',
    label: 'Notifikasi BPOM telah diterbitkan',
    auto: 'bpom.issued',
    evidence: true,
  },
  {
    code: 'sample_approved',
    label: 'Sampel telah disetujui',
    auto: 'sample.approved',
    evidence: true,
  },
  {
    code: 'production_docs_complete',
    label: 'Dokumen produksi telah lengkap',
    auto: null,
    evidence: true,
  },
  {
    code: 'raw_materials_available',
    label: 'Bahan awal telah tersedia',
    auto: 'inventory.raw_material_allocated',
    evidence: false,
  },
  {
    code: 'down_payment_received',
    label: 'Uang muka produksi telah diterima',
    auto: 'payment.verified',
    evidence: false,
  },
  {
    code: 'packaging_available',
    label: 'Kemasan yang diperlukan telah tersedia',
    auto: 'inventory.packaging_allocated',
    evidence: false,
  },
  {
    code: 'schedule_set',
    label: 'Jadwal produksi telah ditetapkan',
    auto: null,
    evidence: false,
  },
  {
    code: 'packaging_selected',
    label: 'Kemasan produk telah dipilih dan gambarnya tersedia',
    auto: 'product.packaging_selected',
    evidence: false,
  },
];

// Libur nasional bertanggal tetap. Yang bergerak (Idul Fitri, Nyepi, Waisak, Idul Adha, dll.) dan
// cuti bersama harus diinput manual dari SKB Tiga Menteri — sengaja tidak ditebak di seed.
const FIXED_HOLIDAYS: [string, string][] = [
  ['01-01', 'Tahun Baru Masehi'],
  ['05-01', 'Hari Buruh Internasional'],
  ['06-01', 'Hari Lahir Pancasila'],
  ['08-17', 'Hari Kemerdekaan RI'],
  ['12-25', 'Hari Raya Natal'],
];

// Nilai bisnis & parameter yang belum final → konfigurasi (aturan emas #8).
const SETTINGS: [string, unknown, string][] = [
  ['app.timezone', 'Asia/Jakarta', 'Zona waktu seluruh perhitungan tanggal'],
  ['scheduler.daily_run_at', '07:00', 'Jam scheduler deadline harian (WIB)'],
  [
    'inventory.expiry_warning_days',
    30,
    'Peringatan lot mendekati kedaluwarsa (hari kalender). Asumsi, perlu konfirmasi Ops',
  ],
  [
    'inventory.alert_renotify_days',
    7,
    'Peringatan stok yang sama tidak dikirim ulang ke orang yang sama dalam rentang ini (hari kalender). Asumsi',
  ],
  [
    'inventory.plan_horizon_days',
    30,
    'Peringatan "tidak cukup untuk rencana": PO dengan rencana produksi dalam rentang ini (hari kalender). Asumsi',
  ],
  [
    'calendar.working_days',
    [1, 2, 3, 4, 5],
    'Hari kerja (1=Senin … 7=Minggu). Asumsi: Senin–Jumat, perlu konfirmasi Legal',
  ],
  [
    'calendar.cuti_bersama_is_holiday',
    true,
    'Cuti bersama dihitung libur. Asumsi, perlu konfirmasi Legal',
  ],
  [
    'calendar.count_starts_next_day',
    true,
    'Hari ke-1 = hari setelah peristiwa. Asumsi, perlu konfirmasi Legal',
  ],
  [
    'bpom.require_sample_approval',
    true,
    'Notifikasi BPOM tidak boleh "Siap Diajukan" sebelum sampel disetujui (BR-03). Asumsi: wajib, perlu konfirmasi Legal/CS',
  ],
  [
    'dashboard.deadline_warning_days',
    60,
    'Dashboard Legal: deadline produksi pertama (DL-01) yang jatuh tempo dalam N hari dianggap mendekati batas',
  ],
  [
    'po.default_deposit_pct',
    30,
    'Persen Deposit default pada PO Induk (BRD: 30%). Dapat diubah per PO.',
  ],
  [
    'po.default_dp_pct',
    50,
    'Persen uang muka (DP) default pada PO Produksi Sekaligus (BRD: 50%). Dapat diubah per PO.',
  ],
  [
    'po.default_tolerance_pct',
    10,
    'Toleransi qty serah per item PO (BRD: ±10%). Dapat diubah per item.',
  ],
  [
    'po.required_verifications',
    ['legal', 'ops'],
    'Verifikasi yang wajib selesai sebelum PO ke approval (FR-PO-05): legal = kesesuaian perjanjian, ops = kapasitas',
  ],
  [
    'reports.aging_days',
    [30, 60, 90],
    'Batas hari keterlambatan untuk kelompok aging piutang di laporan RP-05. Asumsi umum 30/60/90, perlu konfirmasi Finance',
  ],
  ['auth.idle_timeout_minutes', 30, 'Idle timeout sesi'],
  ['auth.absolute_timeout_hours', 12, 'Batas absolut sesi'],
  [
    'auth.max_failed_logins',
    5,
    'Percobaan login gagal sebelum lockout sementara',
  ],
  ['auth.lockout_minutes', 15, 'Durasi lockout sementara'],
  ['auth.totp_required_roles', ['DIR', 'FINANCE'], 'Role yang wajib 2FA TOTP'],
  [
    'invoice.number_format',
    'INV/{YYYY}/{SEQ:5}',
    'Format nomor invoice (sequence per tahun)',
  ],
  [
    'project.intake_followup_tasks',
    [
      {
        role: 'CS',
        title: 'Kumpulkan dokumen identitas dan NIB klien',
        activityCode: 'intake_client_docs',
      },
      {
        role: 'LEGAL',
        title: 'Susun draf perjanjian kerja sama',
        activityCode: 'intake_agreement_draft',
      },
      {
        role: 'OPS',
        title: 'Nilai kelayakan produksi dan kebutuhan bahan',
        activityCode: 'intake_feasibility',
      },
    ],
    'Task lanjutan otomatis saat intake proyek menjadi "Siap Dilanjutkan" (FR-CL-02). Daftar awal adalah asumsi, perlu konfirmasi perusahaan',
  ],
  [
    'signature.allowed_roles',
    ['DIR', 'LEGAL', 'OPS'],
    'Peran yang boleh menandatangani dokumen secara elektronik di aplikasi (tanda tangan internal, bukan tanda tangan tersertifikasi)',
  ],
  ['po.default_deposit_pct', 30, 'Default Deposit PO Induk (%)'],
  ['po.default_dp_pct', 50, 'Default uang muka PO Sekaligus/Parsial (%)'],
  ['po.default_tolerance_pct', 10, 'Default toleransi qty per item PO (%)'],
];

async function main() {
  // roles
  const roleId: Record<string, bigint> = {};
  for (const r of ROLES) {
    const row = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name },
      create: { code: r.code, name: r.name },
    });
    roleId[r.code] = row.id;
  }

  // role_permissions (ganti seluruhnya agar seed konsisten dengan matriks)
  await prisma.rolePermission.deleteMany({});
  const perms = Object.entries(MATRIX).flatMap(([module, cells]) =>
    cells.flatMap((cell, i) =>
      permissionsFor(cell).map((p) => ({
        roleId: roleId[ROLE_ORDER[i]],
        module,
        ...p,
      })),
    ),
  );
  const menuPerms = Object.entries(MENU).flatMap(([role, modules]) =>
    modules.map((module) => ({
      roleId: roleId[role],
      module,
      action: 'menu',
      scope: 'all',
    })),
  );
  await prisma.rolePermission.createMany({ data: [...perms, ...menuPerms] });

  // approval_workflows: matriks approval adalah konfigurasi (aturan emas #8). Hanya dibuat bila belum ada, agar perubahan
  // perusahaan tidak tertimpa. Perjanjian: satu langkah "setujui" oleh Direktur (BRD v1.0 §4A, §6).
  const hasAgreementWorkflow = await prisma.approvalWorkflow.findFirst({
    where: { transactionType: 'agreement', deletedAt: null },
  });
  if (!hasAgreementWorkflow)
    await prisma.approvalWorkflow.create({
      data: {
        transactionType: 'agreement',
        mode: 'salah_satu',
        approvalWorkflowStepsByWorkflow: {
          create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
        },
      },
    });

  // PO: satu langkah "setujui" oleh Direktur untuk semua nilai (default; rentang nilai/langkah lain = konfigurasi perusahaan)
  const hasPoWorkflow = await prisma.approvalWorkflow.findFirst({
    where: { transactionType: 'po', deletedAt: null },
  });
  if (!hasPoWorkflow)
    await prisma.approvalWorkflow.create({
      data: {
        transactionType: 'po',
        mode: 'salah_satu',
        approvalWorkflowStepsByWorkflow: {
          create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
        },
      },
    });

  // Deposit (BR-12/13): pengembalian = satu langkah Direktur; keputusan atas Deposit PO batal = periksa Legal lalu setujui Direktur
  const hasRefundWorkflow = await prisma.approvalWorkflow.findFirst({
    where: { transactionType: 'deposit_refund', deletedAt: null },
  });
  if (!hasRefundWorkflow)
    await prisma.approvalWorkflow.create({
      data: {
        transactionType: 'deposit_refund',
        mode: 'salah_satu',
        approvalWorkflowStepsByWorkflow: {
          create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
        },
      },
    });
  const hasDecisionWorkflow = await prisma.approvalWorkflow.findFirst({
    where: { transactionType: 'deposit_decision', deletedAt: null },
  });
  if (!hasDecisionWorkflow)
    await prisma.approvalWorkflow.create({
      data: {
        transactionType: 'deposit_decision',
        mode: 'semua_berurutan',
        approvalWorkflowStepsByWorkflow: {
          create: [
            { stepNo: 1, stepKind: 'periksa', roleId: roleId.LEGAL },
            { stepNo: 2, stepKind: 'setujui', roleId: roleId.DIR },
          ],
        },
      },
    });

  // Rekonsiliasi (FR-FN-05): satu langkah setujui oleh Direktur (default; angka/langkah lain = konfigurasi perusahaan)
  const hasReconWorkflow = await prisma.approvalWorkflow.findFirst({
    where: { transactionType: 'reconciliation', deletedAt: null },
  });
  if (!hasReconWorkflow)
    await prisma.approvalWorkflow.create({
      data: {
        transactionType: 'reconciliation',
        mode: 'salah_satu',
        approvalWorkflowStepsByWorkflow: {
          create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
        },
      },
    });

  // Surat hukum (BRD §27): teguran, Force Majeure, pengakhiran = satu langkah setujui oleh Direktur (default; konfigurasi perusahaan)
  for (const transactionType of [
    'warning_letter',
    'force_majeure',
    'termination',
  ]) {
    const exists = await prisma.approvalWorkflow.findFirst({
      where: { transactionType, deletedAt: null },
    });
    if (!exists)
      await prisma.approvalWorkflow.create({
        data: {
          transactionType,
          mode: 'salah_satu',
          approvalWorkflowStepsByWorkflow: {
            create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
          },
        },
      });
  }

  // Purchase Request dan stock opname (FR-IN-05/06): satu langkah setujui oleh Direktur (default; konfigurasi perusahaan)
  for (const transactionType of ['purchase_request', 'stock_opname']) {
    const exists = await prisma.approvalWorkflow.findFirst({
      where: { transactionType, deletedAt: null },
    });
    if (!exists)
      await prisma.approvalWorkflow.create({
        data: {
          transactionType,
          mode: 'salah_satu',
          approvalWorkflowStepsByWorkflow: {
            create: [{ stepNo: 1, stepKind: 'setujui', roleId: roleId.DIR }],
          },
        },
      });
  }

  // deadline_rules
  for (const d of CONTRACTUAL) {
    const data = {
      kind: 'kontraktual',
      name: d.name,
      baseEvent: d.base_event,
      direction: d.direction,
      amount: d.amount,
      unit: d.unit,
      responsibleRoleId: roleId[d.role],
      isActive: d.active ?? true,
    };
    await prisma.deadlineRule.upsert({
      where: { code: d.code },
      update: data,
      create: { code: d.code, ...data },
    });
  }
  for (const [code, name, baseEvent] of SLA) {
    // update kosong: jangan menimpa angka yang sudah diisi perusahaan
    await prisma.deadlineRule.upsert({
      where: { code },
      update: {},
      create: {
        code,
        kind: 'sla',
        name,
        baseEvent,
        direction: 'setelah',
        amount: null,
        unit: 'hari_kerja',
        isActive: false,
      },
    });
  }

  // reminder_schedules default
  if (
    (await prisma.reminderSchedule.count({ where: { ruleId: null } })) === 0
  ) {
    await prisma.reminderSchedule.createMany({
      data: REMINDERS.map((r) => ({
        offsetDays: r.offset_days,
        level: r.level,
        recipients: r.recipients,
      })),
    });
  }

  // delay_reasons
  if ((await prisma.delayReason.count()) === 0) {
    await prisma.delayReason.createMany({
      data: DELAY_REASONS.map(([name, party, requiresNote]) => ({
        name,
        party,
        requiresNote,
      })),
    });
  }

  // checklist template "Produksi standar"
  const tpl = await prisma.checklistTemplate.upsert({
    where: { code: 'PRODUKSI_STANDAR' },
    update: {},
    create: {
      code: 'PRODUKSI_STANDAR',
      name: 'Produksi standar',
      workType: 'produksi',
      isActive: true,
    },
  });
  if (
    (await prisma.checklistTemplateItem.count({
      where: { templateId: tpl.id },
    })) === 0
  ) {
    await prisma.checklistTemplateItem.createMany({
      data: CHECKLIST.map((c, i) => ({
        templateId: tpl.id,
        sortNo: i + 1,
        code: c.code,
        label: c.label,
        autoEvent: c.auto,
        evidenceRequired: c.evidence,
        isRequired: true,
      })),
    });
  }

  // holidays (tanggal tetap, 2026–2027)
  for (const year of [2026, 2027]) {
    for (const [md, name] of FIXED_HOLIDAYS) {
      const date = new Date(`${year}-${md}T00:00:00Z`);
      await prisma.holiday.upsert({
        where: { holidayDate: date },
        update: {},
        create: { holidayDate: date, name, type: 'libur_nasional' },
      });
    }
  }

  // system_settings
  for (const [key, value, description] of SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { key },
      update: {},
      create: { key, value: value as never, description },
    });
  }

  // admin awal (opsional)
  const { SEED_ADMIN_EMAIL: email, SEED_ADMIN_PASSWORD: password } =
    process.env;
  if (email && password) {
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        name: 'Administrator',
        userKind: 'pengawasan',
        isActive: true,
        passwordHash: await argon2.hash(password),
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: roleId.DIR } },
      update: {},
      create: { userId: user.id, roleId: roleId.DIR },
    });
  }

  console.log(
    `seed ok: ${ROLES.length} roles, ${perms.length} permissions, ${CONTRACTUAL.length}+${SLA.length} deadline rules`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
