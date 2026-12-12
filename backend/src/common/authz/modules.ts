/**
 * Peta `role_permissions.module` → subject CASL (nama model Prisma, atau subject virtual untuk
 * modul tanpa tabel sendiri). Modul yang tidak dipetakan tidak memberi izin apa pun (fail closed).
 */
export const MODULE_SUBJECTS: Record<string, string[]> = {
  dashboard: ['Dashboard'],
  clients: ['Client', 'ClientContact'],
  products: ['Product', 'SampleIteration', 'PackagingDesign', 'ProductBom'],
  projects_agreements: [
    'Project',
    'ProjectProduct',
    'Agreement',
    'AgreementClause',
    'AgreementAmendment',
  ],
  bpom: ['BpomNotification'],
  purchase_orders: ['PurchaseOrder', 'PurchaseOrderItem', 'ProductionStage'],
  approvals: [
    'ApprovalRequest',
    'ApprovalRecord',
    'ApprovalWorkflow',
    'ApprovalWorkflowStep',
  ],
  production: ['ProductionRecord', 'ReadinessCheck', 'ProductionBatch'],
  inventory: [
    'Supplier',
    'RawMaterial',
    'PackagingItem',
    'InventoryLocation',
    'InventoryBatch',
    'InventoryTransaction',
    'StockAllocation',
    'StockOpname',
    'StockOpnameLine',
    'PurchaseRequest',
    'PurchaseRequestItem',
  ],
  qc: ['QcRecord', 'RetainedSample'],
  invoices_payments: ['InvoiceRequest', 'Invoice', 'Payment'],
  deposits_reconciliation: ['Deposit', 'Reconciliation', 'FinanceTransaction'],
  delivery: ['Delivery', 'DeliveryItem', 'HandoverRecord'],
  documents: [
    'Document',
    'DocumentVersion',
    'DocumentLink',
    'DocumentSignature',
  ],
  tasks_deadlines: ['Task', 'TaskAssignment', 'Deadline'],
  communications: [
    'CommunicationLog',
    'CommunicationAttachment',
    'CommunicationChannel',
  ],
  complaints: ['Complaint'],
  termination_letters: ['LegalNotice'],
  reports: ['Report'],
  activity_logs: ['ActivityLog'],
  users_config: [
    'User',
    'Role',
    'RolePermission',
    'UserRole',
    'DeadlineRule',
    'ReminderSchedule',
    'Holiday',
    'DelayReason',
    'ChecklistTemplate',
    'ChecklistTemplateItem',
    'SystemSetting',
    'MessageTemplate',
    'EmailAccount',
    'WhatsappIntegration',
  ],
};

/** Data referensi yang boleh dibaca semua pengguna login (mis. alasan keterlambatan, kalender libur). */
export const REFERENCE_READ_SUBJECTS = [
  'DelayReason',
  'Holiday',
  'ChecklistTemplate',
  'ChecklistTemplateItem',
  'DeadlineRule',
  'ReminderSchedule',
];

/** `role_permissions.action` → aksi CASL. `manage` sengaja tanpa `delete`: hapus permanen hanya lewat alur approval Direktur (BR-21). */
export const ACTION_MAP: Record<string, string[]> = {
  view: ['read'],
  manage: ['read', 'create', 'update'],
  verify: ['verify'],
  approve: ['approve'],
  submit: ['submit'],
  delegate: ['delegate'],
  /** Bukan izin data: hanya menandai modul tampil di menu peran itu (RBAC menu). Tidak memberi aksi CASL apa pun. */
  menu: [],
};

/** Subject virtual (bukan tabel). */
export const VIRTUAL_SUBJECTS = new Set(['Dashboard', 'Report']);

/**
 * Subject yang tidak boleh DIBUAT oleh peran ber-scope `assigned`. Scope `assigned` berarti "mengerjakan record yang
 * ditugaskan": record baru belum punya tugas, jadi aturan bersyarat `id in [...]` lolos pemeriksaan tipe (tanpa record)
 * dan seolah mengizinkan pembuatan. Membuat data induk hanya untuk peran yang scope-nya `all`/`own`.
 * Dokumen dan Task sengaja tidak masuk daftar ini (unggah bukti oleh PIC; service memeriksa tautannya).
 */
export const NO_CREATE_WHEN_ASSIGNED = new Set([
  'Client',
  'ClientContact',
  'Product',
  'SampleIteration',
  'PackagingDesign',
  'ProductBom',
  'Project',
  'ProjectProduct',
  'Agreement',
  'AgreementClause',
  'AgreementAmendment',
  'BpomNotification',
]);
