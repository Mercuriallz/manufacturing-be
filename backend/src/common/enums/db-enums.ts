// GENERATED oleh scripts/generate-meta.py dari CHECK constraint di migrasi: jangan edit manual.
// Nilai status/enum disimpan sebagai text di DB; daftar ini sumber kebenaran untuk Zod/OpenAPI.

export const ClientsEntityType = ['badan_usaha', 'perorangan'] as const;
export type ClientsEntityType = (typeof ClientsEntityType)[number];

export const ClientsRelationshipStatus = [
  'lead',
  'aktif',
  'nonaktif',
  'diakhiri',
] as const;
export type ClientsRelationshipStatus =
  (typeof ClientsRelationshipStatus)[number];

export const ProductsSampleStatus = [
  'belum',
  'pengembangan',
  'siap',
  'menunggu',
  'revisi',
  'disetujui',
  'batal',
] as const;
export type ProductsSampleStatus = (typeof ProductsSampleStatus)[number];

export const SampleIterationsResult = [
  'menunggu',
  'revisi',
  'disetujui',
  'ditolak',
] as const;
export type SampleIterationsResult = (typeof SampleIterationsResult)[number];

export const PackagingDesignsStatus = [
  'draft',
  'dikirim',
  'revisi',
  'disetujui',
] as const;
export type PackagingDesignsStatus = (typeof PackagingDesignsStatus)[number];

export const BpomNotificationsStatus = [
  'persiapan',
  'siap',
  'diajukan',
  'perbaikan',
  'menunggu_dok',
  'terbit',
  'tidak_lanjut',
  'khusus',
] as const;
export type BpomNotificationsStatus = (typeof BpomNotificationsStatus)[number];

export const ProjectsIntakeStatus = [
  'lead_baru',
  'pemeriksaan',
  'menunggu_dok',
  'siap',
  'tidak_lanjut',
] as const;
export type ProjectsIntakeStatus = (typeof ProjectsIntakeStatus)[number];

export const ProjectsStatus = [
  'aktif',
  'produksi',
  'menunggu_selesai',
  'selesai',
  'monitoring',
  'khusus',
  'diakhiri',
] as const;
export type ProjectsStatus = (typeof ProjectsStatus)[number];

export const AgreementsSignStatus = [
  'draft',
  'review',
  'menunggu_ttd',
  'ditandatangani',
] as const;
export type AgreementsSignStatus = (typeof AgreementsSignStatus)[number];

export const AgreementClausesUnitOverride = ['HK', 'HKal', 'bulan'] as const;
export type AgreementClausesUnitOverride =
  (typeof AgreementClausesUnitOverride)[number];

export const ProductBomsItemType = ['raw_material', 'packaging'] as const;
export type ProductBomsItemType = (typeof ProductBomsItemType)[number];

export const PurchaseOrdersPoType = [
  'sekaligus',
  'induk',
  'parsial',
  'bpom',
  'desain',
  'tambahan',
] as const;
export type PurchaseOrdersPoType = (typeof PurchaseOrdersPoType)[number];

export const PurchaseOrdersStatus = [
  'draft',
  'verifikasi',
  'menunggu_approval',
  'menunggu_ttd_klien',
  'aktif',
  'dalam_pembatalan',
  'selesai',
  'batal',
] as const;
export type PurchaseOrdersStatus = (typeof PurchaseOrdersStatus)[number];

export const PurchaseOrderItemsStatus = [
  'menunggu',
  'siap',
  'produksi',
  'qc',
  'siap_serah',
  'diserahkan',
] as const;
export type PurchaseOrderItemsStatus =
  (typeof PurchaseOrderItemsStatus)[number];

export const ProductionStagesStatus = [
  'rencana',
  'po_dibuat',
  'selesai',
  'dibekukan',
  'batal',
] as const;
export type ProductionStagesStatus = (typeof ProductionStagesStatus)[number];

export const ProductionRecordsReadiness = ['belum_siap', 'siap'] as const;
export type ProductionRecordsReadiness =
  (typeof ProductionRecordsReadiness)[number];

export const ProductionRecordsStatus = [
  'menunggu',
  'siap',
  'produksi',
  'tertunda',
  'selesai',
  'menunggu_qc',
  'lulus',
  'gagal',
] as const;
export type ProductionRecordsStatus = (typeof ProductionRecordsStatus)[number];

export const ReadinessChecksSource = ['otomatis', 'manual'] as const;
export type ReadinessChecksSource = (typeof ReadinessChecksSource)[number];

export const ProductionBatchesStatus = [
  'menunggu',
  'produksi',
  'tertunda',
  'selesai',
  'menunggu_qc',
  'lulus',
  'gagal',
] as const;
export type ProductionBatchesStatus = (typeof ProductionBatchesStatus)[number];

export const QcRecordsStatus = [
  'menunggu',
  'pemeriksaan',
  'lulus',
  'tidak_lulus',
  'ulang',
] as const;
export type QcRecordsStatus = (typeof QcRecordsStatus)[number];

export const DeliveriesMethod = ['diambil_klien', 'dikirim'] as const;
export type DeliveriesMethod = (typeof DeliveriesMethod)[number];

export const DeliveriesStatus = ['disiapkan', 'dikirim', 'diterima'] as const;
export type DeliveriesStatus = (typeof DeliveriesStatus)[number];

export const ComplaintsType = [
  'kurang_qty',
  'kemasan_rusak',
  'cacat_terlihat',
  'cacat_tersembunyi',
  'lainnya',
] as const;
export type ComplaintsType = (typeof ComplaintsType)[number];

export const ComplaintsStatus = [
  'baru',
  'investigasi',
  'menunggu_klien',
  'selesai',
  'ditolak',
] as const;
export type ComplaintsStatus = (typeof ComplaintsStatus)[number];

export const InventoryBatchesItemType = ['raw_material', 'packaging'] as const;
export type InventoryBatchesItemType =
  (typeof InventoryBatchesItemType)[number];

export const InventoryBatchesQualityStatus = [
  'karantina',
  'lulus',
  'ditolak',
  'kedaluwarsa',
] as const;
export type InventoryBatchesQualityStatus =
  (typeof InventoryBatchesQualityStatus)[number];

export const InventoryTransactionsTxnType = [
  'masuk',
  'keluar',
  'pakai',
  'retur',
  'penyesuaian',
  'rusak',
  'kedaluwarsa',
  'pindah',
  'opname',
] as const;
export type InventoryTransactionsTxnType =
  (typeof InventoryTransactionsTxnType)[number];

export const StockAllocationsStatus = ['aktif', 'dipakai', 'dilepas'] as const;
export type StockAllocationsStatus = (typeof StockAllocationsStatus)[number];

export const StockOpnameStatus = ['draft', 'dihitung', 'disetujui'] as const;
export type StockOpnameStatus = (typeof StockOpnameStatus)[number];

export const PurchaseRequestsStatus = [
  'draft',
  'diajukan',
  'disetujui',
  'dipesan',
  'diterima',
  'batal',
] as const;
export type PurchaseRequestsStatus = (typeof PurchaseRequestsStatus)[number];

export const PurchaseRequestItemsItemType = [
  'raw_material',
  'packaging',
] as const;
export type PurchaseRequestItemsItemType =
  (typeof PurchaseRequestItemsItemType)[number];

export const InvoiceRequestsInvoiceType = [
  'deposit',
  'uang_muka',
  'pelunasan',
  'bpom',
  'stabilitas',
  'desain',
  'kirim',
  'reimburse',
] as const;
export type InvoiceRequestsInvoiceType =
  (typeof InvoiceRequestsInvoiceType)[number];

export const InvoiceRequestsStatus = [
  'diajukan',
  'diperiksa',
  'dikembalikan',
  'diterbitkan',
] as const;
export type InvoiceRequestsStatus = (typeof InvoiceRequestsStatus)[number];

export const InvoicesInvoiceType = [
  'deposit',
  'uang_muka',
  'pelunasan',
  'bpom',
  'stabilitas',
  'desain',
  'kirim',
  'reimburse',
] as const;
export type InvoicesInvoiceType = (typeof InvoicesInvoiceType)[number];

export const InvoicesStatus = [
  'draft',
  'terbit',
  'menunggu',
  'sebagian',
  'lunas',
  'terlambat',
  'batal',
] as const;
export type InvoicesStatus = (typeof InvoicesStatus)[number];

export const PaymentsStatus = [
  'menunggu_verifikasi',
  'terverifikasi',
  'ditolak',
] as const;
export type PaymentsStatus = (typeof PaymentsStatus)[number];

export const DepositsStatus = [
  'ditagih',
  'diterima',
  'ditahan',
  'dalam_pemeriksaan',
  'siap_kembali',
  'dikembalikan',
  'hak_perusahaan',
  'penyelesaian_lain',
] as const;
export type DepositsStatus = (typeof DepositsStatus)[number];

export const ReconciliationsReconType = [
  'kurang',
  'lebih',
  'biaya_tambahan',
  'refund',
  'rebate',
  'deposit',
] as const;
export type ReconciliationsReconType =
  (typeof ReconciliationsReconType)[number];

export const ReconciliationsStatus = [
  'draft',
  'menunggu_approval',
  'disetujui',
  'selesai',
] as const;
export type ReconciliationsStatus = (typeof ReconciliationsStatus)[number];

export const FinanceTransactionsTxnType = [
  'refund',
  'pengembalian_deposit',
  'rebate',
  'biaya_tambahan',
] as const;
export type FinanceTransactionsTxnType =
  (typeof FinanceTransactionsTxnType)[number];

export const UsersUserKind = ['pengawasan', 'pelaksana'] as const;
export type UsersUserKind = (typeof UsersUserKind)[number];

export const TasksStatus = [
  'belum',
  'proses',
  'menunggu_klien',
  'menunggu_internal',
  'revisi',
  'selesai',
  'batal',
] as const;
export type TasksStatus = (typeof TasksStatus)[number];

export const DeadlineRulesKind = ['kontraktual', 'sla'] as const;
export type DeadlineRulesKind = (typeof DeadlineRulesKind)[number];

export const DeadlineRulesDirection = ['setelah', 'sebelum'] as const;
export type DeadlineRulesDirection = (typeof DeadlineRulesDirection)[number];

export const DeadlineRulesUnit = [
  'hari_kerja',
  'hari_kalender',
  'bulan',
] as const;
export type DeadlineRulesUnit = (typeof DeadlineRulesUnit)[number];

export const DeadlinesStatus = [
  'berjalan',
  'terpenuhi',
  'terlewat',
  'dibatalkan',
] as const;
export type DeadlinesStatus = (typeof DeadlinesStatus)[number];

export const ReminderSchedulesLevel = [
  'pengingat',
  'peringatan',
  'terlambat',
  'eskalasi',
] as const;
export type ReminderSchedulesLevel = (typeof ReminderSchedulesLevel)[number];

export const NotificationsChannel = ['in_app', 'email', 'wa'] as const;
export type NotificationsChannel = (typeof NotificationsChannel)[number];

export const HolidaysType = [
  'libur_nasional',
  'cuti_bersama',
  'libur_perusahaan',
] as const;
export type HolidaysType = (typeof HolidaysType)[number];

export const DelayReasonsParty = ['klien', 'perusahaan', 'eksternal'] as const;
export type DelayReasonsParty = (typeof DelayReasonsParty)[number];

export const ApprovalWorkflowsMode = ['salah_satu', 'semua_berurutan'] as const;
export type ApprovalWorkflowsMode = (typeof ApprovalWorkflowsMode)[number];

export const ApprovalWorkflowStepsStepKind = ['periksa', 'setujui'] as const;
export type ApprovalWorkflowStepsStepKind =
  (typeof ApprovalWorkflowStepsStepKind)[number];

export const ApprovalRequestsStatus = [
  'draft',
  'diajukan',
  'menunggu_periksa',
  'menunggu_setuju',
  'disetujui',
  'ditolak',
  'revisi',
  'batal',
] as const;
export type ApprovalRequestsStatus = (typeof ApprovalRequestsStatus)[number];

export const ApprovalRecordsDecision = [
  'periksa_ok',
  'setuju',
  'tolak',
  'revisi',
] as const;
export type ApprovalRecordsDecision = (typeof ApprovalRecordsDecision)[number];

export const DocumentsStatus = [
  'draft',
  'aktif',
  'diganti',
  'kedaluwarsa',
] as const;
export type DocumentsStatus = (typeof DocumentsStatus)[number];

export const CommunicationChannelsKind = [
  'whatsapp',
  'email',
  'telepon',
  'tatap_muka',
  'manual',
] as const;
export type CommunicationChannelsKind =
  (typeof CommunicationChannelsKind)[number];

export const CommunicationLogsDirection = ['keluar', 'masuk'] as const;
export type CommunicationLogsDirection =
  (typeof CommunicationLogsDirection)[number];

export const MessageTemplatesChannel = ['in_app', 'email', 'wa'] as const;
export type MessageTemplatesChannel = (typeof MessageTemplatesChannel)[number];

export const LegalNoticesNoticeType = [
  'teguran',
  'force_majeure',
  'pengakhiran',
] as const;
export type LegalNoticesNoticeType = (typeof LegalNoticesNoticeType)[number];

export const LegalNoticesStatus = [
  'draft',
  'menunggu_approval',
  'disetujui',
  'berjalan',
  'inventarisasi',
  'selesai',
  'batal',
] as const;
export type LegalNoticesStatus = (typeof LegalNoticesStatus)[number];

export const CommunicationLogsTopic = [
  'umum',
  'legal',
  'operasional',
  'keuangan',
] as const;
export type CommunicationLogsTopic = (typeof CommunicationLogsTopic)[number];
