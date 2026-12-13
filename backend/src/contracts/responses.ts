import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import * as E from '../common/enums/db-enums';

/**
 * Skema RESPONSE API (kontrak ke frontend). Dipublikasikan ke OpenAPI lewat @ApiOkResponse supaya Orval menghasilkan
 * tipe response; kecocokannya dengan respons asli dijaga `test/contract.e2e-spec.ts`.
 * Konvensi serialisasi: PK/FK bigint → string, timestamp & tanggal → string ISO, uang → string desimal.
 */
const id = z.string();
const nid = z.string().nullable();
const ts = z.string();
const nts = z.string().nullable();
const ns = z.string().nullable();
/** Kolom audit opsional: sebagian endpoint hanya memilih subset kolom relasi (mis. versi dokumen pada detail). */
const auditOpt = {
  createdAt: z.string().optional(),
  createdBy: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
  updatedBy: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
};
const audit = {
  createdAt: ts,
  createdBy: nid,
  updatedAt: ts,
  updatedBy: nid,
  deletedAt: nts,
};

export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    meta: z.object({
      page: z.number().int(),
      pageSize: z.number().int(),
      total: z.number().int(),
    }),
  });

const reason = z.object({
  code: z.string(),
  message: z.string(),
  ref: z.object({ type: z.string(), id: z.string() }).optional(),
});

// ───────── Klien
export const clientContact = z.object({
  id,
  clientId: id,
  name: z.string(),
  position: ns,
  phoneWa: ns,
  email: ns,
  isPrimary: z.boolean(),
  ...audit,
});
export const client = z.object({
  id,
  clientCode: z.string(),
  legalName: z.string(),
  entityType: z.enum(E.ClientsEntityType),
  brandName: ns,
  nib: ns,
  address: ns,
  phone: ns,
  email: ns,
  relationshipStatus: z.enum(E.ClientsRelationshipStatus),
  ...audit,
});
export const clientDetail = client.extend({
  clientContactsByClient: z.array(clientContact),
});
export const clientCreated = clientDetail.extend({
  warnings: z.array(reason),
});

// ───────── Produk
export const product = z.object({
  id,
  productCode: z.string(),
  clientId: id,
  name: z.string(),
  category: ns,
  specification: ns,
  formulaRef: ns,
  sampleStatus: z.enum(E.ProductsSampleStatus),
  activeBpomId: nid,
  shelfLifeMonths: z.number().int().nullable(),
  usagePeriodEnd: nts,
  packagingItemId: nid,
  ...audit,
});
export const sampleIteration = z.object({
  id,
  productId: id,
  iterationNo: z.number().int(),
  sentDate: nts,
  clientResponseDate: nts,
  result: z.enum(E.SampleIterationsResult).nullable(),
  revisionNotes: ns,
  approvalDocId: nid,
  ...audit,
});

// ───────── Proyek
export const project = z.object({
  id,
  projectCode: z.string(),
  clientId: id,
  name: z.string(),
  startDate: nts,
  picCsId: nid,
  picLegalId: nid,
  picOpsId: nid,
  intakeStatus: z.enum(E.ProjectsIntakeStatus),
  status: z.enum(E.ProjectsStatus),
  notes: ns,
  ...audit,
});
const projectProduct = z.object({ projectId: id, productId: id, ...audit });
export const projectDetail = project.extend({
  projectProductsByProject: z.array(projectProduct.extend({ product })),
});
export const projectCreated = project.extend({
  projectProductsByProject: z.array(projectProduct),
});

// ───────── Task
export const task = z.object({
  id,
  entityType: z.string(),
  entityId: id,
  activityCode: ns,
  title: z.string(),
  picUserId: nid,
  startDate: nts,
  deadlineId: nid,
  status: z.enum(E.TasksStatus),
  isOverdue: z.boolean(),
  evidenceRequired: z.boolean(),
  delayReasonId: nid,
  delayNote: ns,
  nextTaskId: nid,
  completedAt: nts,
  ...audit,
});
export const taskDetail = task.extend({
  evidenceCount: z.number().int(),
  taskAssignmentsByTask: z.array(
    z.object({
      id,
      taskId: id,
      assigneeId: id,
      assignedBy: nid,
      assignedAt: ts,
      endedAt: nts,
      ...audit,
    }),
  ),
});

// ───────── Perjanjian
export const agreement = z.object({
  id,
  projectId: id,
  agreementNo: z.string(),
  signedDate: nts,
  startDate: nts,
  endDate: nts,
  signStatus: z.enum(E.AgreementsSignStatus),
  terminationNoticeDate: nts,
  terminationEffectiveDate: nts,
  specialTerms: ns,
  ...audit,
});
/** Item daftar perjanjian: ditambah ringkasan proyek agar klien dapat ditampilkan. */
export const agreementListItem = agreement.extend({
  project: z.object({ id, name: z.string(), clientId: id }),
});
export const agreementDetail = agreement.extend({
  documentCount: z.number().int(),
  agreementClausesByAgreement: z.array(
    z.object({
      id,
      agreementId: id,
      articleRef: ns,
      obligationType: ns,
      deadlineRuleId: nid,
      daysOverride: z.number().int().nullable(),
      unitOverride: z.string(),
      clauseText: ns,
      ...audit,
    }),
  ),
  agreementAmendmentsByAgreement: z.array(
    z.object({
      id,
      agreementId: id,
      amendmentNo: z.string(),
      effectiveDate: nts,
      summary: ns,
      ...audit,
    }),
  ),
});

// ───────── Dokumen
export const document = z.object({
  id,
  name: z.string(),
  docType: ns,
  docCategory: ns,
  docNumber: ns,
  docDate: nts,
  issuer: ns,
  status: z.enum(E.DocumentsStatus),
  accessLevel: ns,
  currentVersion: z.number().int(),
  ...audit,
});
export const documentDetail = document.extend({
  documentVersionsByDocument: z.array(
    z.object({
      id,
      versionNo: z.number().int(),
      mimeType: ns,
      uploadedBy: nid,
      uploadedAt: ts,
      notes: ns,
      storagePath: z.string().optional(),
      ...auditOpt,
    }),
  ),
  documentLinksByDocument: z.array(
    z.object({
      id,
      documentId: id,
      entityType: z.string(),
      entityId: id,
      ...auditOpt,
    }),
  ),
});
export const uploadUrl = z.object({
  uploadUrl: z.string(),
  storagePath: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresInSeconds: z.number().int(),
});

// ───────── Activity log
export const activityLog = z.object({
  id,
  occurredAt: ts,
  userId: nid,
  entityType: z.string(),
  entityId: id,
  action: z.string(),
  beforeData: z.unknown().nullable(),
  afterData: z.unknown().nullable(),
  requestId: ns,
  note: ns,
  correctsLogId: nid,
});

// ───────── State machine
export const availableTransitions = z.object({
  status: z.string(),
  transitions: z.array(
    z.object({
      action: z.string(),
      to: z.string(),
      allowed: z.boolean(),
      reasons: z.array(reason),
    }),
  ),
});
export const transitionResult = z.object({
  id,
  from: z.string(),
  to: z.string(),
  entity: z.unknown(),
});

// ───────── Sesi
export const me = z.object({
  user: z.object({
    id,
    name: z.string(),
    email: z.string(),
    userKind: z.string(),
    roles: z.array(z.string()),
  }),
  /** Aturan CASL yang di-pack (`@casl/ability/extra`); FE memakai `unpackRules`. */
  abilities: z.array(z.unknown()),
  /** Modul yang tampil di menu (RBAC menu, diatur di Hak Akses Modul). */
  menuModules: z.array(z.string()),
});

// ───────── DTO kelas (untuk @ApiOkResponse({ type }))
export class ClientDto extends createZodDto(client) {}
export class ClientDetailDto extends createZodDto(clientDetail) {}
export class ClientCreatedDto extends createZodDto(clientCreated) {}
export class ClientContactDto extends createZodDto(clientContact) {}
export class ClientPageDto extends createZodDto(paginated(client)) {}
export class ProductDto extends createZodDto(product) {}
export class ProductPageDto extends createZodDto(paginated(product)) {}
export class SampleIterationDto extends createZodDto(sampleIteration) {}
export class ProjectDto extends createZodDto(project) {}
export class ProjectCreatedDto extends createZodDto(projectCreated) {}
export class ProjectDetailDto extends createZodDto(projectDetail) {}
export class ProjectPageDto extends createZodDto(paginated(project)) {}
export const delayReason = z.object({
  id,
  name: z.string(),
  /** Pihak penyebab: klien, perusahaan, atau eksternal. */
  party: z.string(),
  requiresNote: z.boolean(),
});
export class DelayReasonListDto extends createZodDto(
  z.object({ data: z.array(delayReason) }),
) {}
export const userDirectoryItem = z.object({
  id,
  name: z.string(),
  roles: z.array(z.string()),
});
export class UserDirectoryListDto extends createZodDto(
  z.object({ data: z.array(userDirectoryItem) }),
) {}
export class TaskDto extends createZodDto(task) {}
export class TaskDetailDto extends createZodDto(taskDetail) {}
export class TaskPageDto extends createZodDto(paginated(task)) {}
export class AgreementDto extends createZodDto(agreement) {}
export class AgreementDetailDto extends createZodDto(agreementDetail) {}
export class AgreementPageDto extends createZodDto(
  paginated(agreementListItem),
) {}
export class DocumentDto extends createZodDto(document) {}
export class DocumentDetailDto extends createZodDto(documentDetail) {}
export class DocumentPageDto extends createZodDto(paginated(document)) {}
export class UploadUrlResponseDto extends createZodDto(uploadUrl) {}
export class ActivityLogPageDto extends createZodDto(paginated(activityLog)) {}
export class AvailableTransitionsDto extends createZodDto(
  availableTransitions,
) {}
export class TransitionResultDto extends createZodDto(transitionResult) {}
export class MeDto extends createZodDto(me) {}

// ───────── Approval
export const approvalRequest = z.object({
  id,
  workflowId: id,
  entityType: z.string(),
  entityId: id,
  amount: ns,
  proposerId: id,
  currentStep: z.number().int().nullable(),
  status: z.enum(E.ApprovalRequestsStatus),
  requestedAt: nts,
  decidedAt: nts,
  transactionType: z.string(),
  entityLabel: z.string(),
  proposerName: z.string(),
  stepKind: ns,
  /** true bila user ini boleh memutuskan sekarang (peran cocok dengan langkah aktif dan bukan pengusul, BR-16). */
  canDecide: z.boolean(),
  ...audit,
});
export const approvalRecord = z.object({
  id,
  approvalRequestId: id,
  stepNo: z.number().int(),
  actorId: id,
  actorName: z.string(),
  decision: z.enum(E.ApprovalRecordsDecision),
  notes: ns,
  decidedAt: ts,
  ...audit,
});
export const approvalRequestDetail = approvalRequest.extend({
  records: z.array(approvalRecord),
});
export class ApprovalRequestDto extends createZodDto(approvalRequest) {}
export class ApprovalRequestPageDto extends createZodDto(
  paginated(approvalRequest),
) {}
export class ApprovalRequestDetailDto extends createZodDto(
  approvalRequestDetail,
) {}

// ───────── Dashboard
export const DASHBOARD_ATTENTION_KINDS = [
  'task_overdue',
  'agreement_review',
  'agreement_expiring',
  'po_decision',
] as const;
export const dashboardDirector = z.object({
  generatedAt: ts,
  expiringWithinDays: z.number().int(),
  counts: z.object({
    activeClients: z.number().int(),
    leadClients: z.number().int(),
    activeProducts: z.number().int(),
    productsAwaitingClient: z.number().int(),
    activeProjects: z.number().int(),
    projectsInIntake: z.number().int(),
    openTasks: z.number().int(),
    overdueTasks: z.number().int(),
    agreementsAwaitingApproval: z.number().int(),
    agreementsExpiring: z.number().int(),
    activePurchaseOrders: z.number().int(),
    productionsInProgress: z.number().int(),
    bpomNearDeadline: z.number().int(),
    unpaidInvoices: z.number().int(),
    openComplaints: z.number().int(),
  }),
  /** Total Deposit yang masih dikuasai perusahaan (string desimal). */
  depositHeldTotal: z.string(),
  /** Task terlambat atau menunggu, dikelompokkan menurut pihak penyebab (BRD §23). */
  delayByParty: z.object({
    klien: z.number().int(),
    perusahaan: z.number().int(),
    eksternal: z.number().int(),
    tanpaPenyebab: z.number().int(),
  }),
  /** "Critical Attention": persoalan yang perlu perhatian atau keputusan Direktur, terdesak lebih dulu. */
  attention: z.array(
    z.object({
      kind: z.enum(DASHBOARD_ATTENTION_KINDS),
      title: z.string(),
      detail: ns,
      date: ns,
      ref: z.object({ type: z.string(), id: z.string() }),
    }),
  ),
});
export class DashboardDirectorDto extends createZodDto(dashboardDirector) {}

// Dashboard per peran (BRD v1.0 §26–28)
const dashItem = z.object({
  id,
  title: z.string(),
  detail: ns.optional(),
  clientName: ns.optional(),
  date: ns.optional(),
  /** Nilai uang (string desimal) untuk kartu keuangan; diformat rupiah oleh UI. */
  amount: ns.optional(),
  ref: z.object({ type: z.string(), id: z.string() }),
});
const waiting = z.array(z.string());
export const dashboardCs = z.object({
  generatedAt: ts,
  counts: z.object({
    productsInBpom: z.number().int(),
    newClients: z.number().int(),
    clientsAwaitingDocuments: z.number().int(),
    productsAwaitingSampleApproval: z.number().int(),
    productsInDevelopment: z.number().int(),
    myOpenTasks: z.number().int(),
    followUpsToday: z.number().int(),
    approvalsWaiting: z.number().int(),
    posAwaitingClient: z.number().int(),
    openComplaints: z.number().int(),
    scheduledDeliveries: z.number().int(),
  }),
  complaints: z.array(dashItem),
  deliveries: z.array(dashItem),
  followUps: z.array(dashItem),
  awaitingPo: z.array(dashItem),
  awaitingDocuments: z.array(dashItem),
  awaitingSample: z.array(dashItem),
  inBpom: z.array(dashItem),
  waitingModules: waiting,
});
export const dashboardLegal = z.object({
  generatedAt: ts,
  expiringWithinDays: z.number().int(),
  counts: z.object({
    agreementsExpiring: z.number().int(),
    agreementsUnsigned: z.number().int(),
    agreementsDraft: z.number().int(),
    agreementsInReview: z.number().int(),
    agreementsAwaitingSignature: z.number().int(),
    myOpenTasks: z.number().int(),
    approvalsWaiting: z.number().int(),
    openDeadlines: z.number().int(),
    overdueDeadlines: z.number().int(),
    firstProductionNear: z.number().int(),
    posToVerify: z.number().int(),
    noticesToSend: z.number().int(),
    warningsInProgress: z.number().int(),
    terminationsInProgress: z.number().int(),
    defaultRisks: z.number().int(),
    terminationDeposits: z.number().int(),
  }),
  noticesToSend: z.array(dashItem),
  warnings: z.array(dashItem),
  terminations: z.array(dashItem),
  defaultRisks: z.array(dashItem),
  terminationDeposits: z.array(dashItem),
  posToVerify: z.array(dashItem),
  deadlineWarningDays: z.number().int(),
  deadlines: z.array(dashItem),
  expiring: z.array(dashItem),
  unsigned: z.array(dashItem),
  waitingModules: waiting,
});
export const dashboardOps = z.object({
  generatedAt: ts,
  counts: z.object({
    productsReady: z.number().int(),
    productsNotReady: z.number().int(),
    projectsAwaitingFeasibility: z.number().int(),
    openTasks: z.number().int(),
    overdueTasks: z.number().int(),
    approvalsWaiting: z.number().int(),
    productionsRunning: z.number().int(),
    productionsToday: z.number().int(),
    productionsOverdue: z.number().int(),
    batchesAwaitingQc: z.number().int(),
    batchesFailedQc: z.number().int(),
    batchesReadyToHandOver: z.number().int(),
  }),
  runningBatches: z.array(dashItem),
  qcPendingBatches: z.array(dashItem),
  qcFailedBatches: z.array(dashItem),
  readyToHandOver: z.array(dashItem),
  workload: z.array(
    z.object({ userId: id, name: z.string(), openTasks: z.number().int() }),
  ),
  notReadyProducts: z.array(dashItem),
  stockAlerts: z.object({
    critical: z.number().int(),
    warning: z.number().int(),
    items: z.array(
      dashItem.extend({ severity: z.enum(['peringatan', 'kritis']) }),
    ),
  }),
  waitingModules: waiting,
});
export const dashboardPic = z.object({
  generatedAt: ts,
  counts: z.object({
    openTasks: z.number().int(),
    overdueTasks: z.number().int(),
    approvalsWaiting: z.number().int(),
  }),
  overdueTasks: z.array(dashItem),
  upcomingTasks: z.array(dashItem),
  waitingModules: waiting,
});
export const dashboardFinance = z.object({
  generatedAt: ts,
  counts: z.object({
    requestsWaiting: z.number().int(),
    invoicesOutstanding: z.number().int(),
    invoicesOverdue: z.number().int(),
    paymentsToVerify: z.number().int(),
    openTasks: z.number().int(),
    approvalsWaiting: z.number().int(),
  }),
  requests: z.array(dashItem),
  overdueInvoices: z.array(dashItem),
  paymentsToVerify: z.array(dashItem),
  waitingModules: waiting,
});
export class DashboardPicDto extends createZodDto(dashboardPic) {}
export class DashboardFinanceDto extends createZodDto(dashboardFinance) {}
export class DashboardCsDto extends createZodDto(dashboardCs) {}
export class DashboardLegalDto extends createZodDto(dashboardLegal) {}
export class DashboardOpsDto extends createZodDto(dashboardOps) {}

// ───────── Deadline Engine (F3)
export const deadline = z.object({
  id,
  ruleId: id,
  clauseId: nid,
  sourceDocId: nid,
  entityType: z.string(),
  entityId: id,
  eventDate: ts,
  dueDate: ts,
  status: z.enum(E.DeadlinesStatus),
  fulfilledAt: nts,
  /** Selisih hari kalender ke jatuh tempo (negatif = terlambat); null bila sudah ditutup. */
  daysLeft: z.number().int().nullable(),
  rule: z.object({
    code: z.string(),
    name: z.string(),
    kind: z.enum(E.DeadlineRulesKind),
    responsibleRoleId: nid,
    defaultArticleRef: ns,
  }),
  ...audit,
});
export const deadlineDetail = deadline.extend({
  tasksByDeadline: z.array(
    z.object({
      id,
      title: z.string(),
      status: z.enum(E.TasksStatus),
      isOverdue: z.boolean(),
      picUserId: nid,
    }),
  ),
});
export const deadlineRule = z.object({
  id,
  code: z.string(),
  kind: z.enum(E.DeadlineRulesKind),
  name: z.string(),
  baseEvent: z.string(),
  direction: z.enum(E.DeadlineRulesDirection),
  amount: z.number().int().nullable(),
  unit: z.enum(E.DeadlineRulesUnit),
  defaultArticleRef: ns,
  responsibleRoleId: nid,
  isActive: z.boolean(),
  reminderSchedulesByRule: z.array(
    z.object({
      offsetDays: z.number().int(),
      level: z.string(),
      recipients: z.string(),
    }),
  ),
  ...audit,
});
export const notification = z.object({
  id,
  userId: id,
  deadlineId: nid,
  entityType: ns,
  entityId: nid,
  channel: z.string(),
  message: z.string(),
  sentAt: nts,
  readAt: nts,
  offsetDays: z.number().int().nullable(),
  ...audit,
});
export class DeadlineDto extends createZodDto(deadline) {}
export class DeadlineDetailDto extends createZodDto(deadlineDetail) {}
export class DeadlinePageDto extends createZodDto(paginated(deadline)) {}
export class DeadlineRuleDto extends createZodDto(
  deadlineRule.omit({ reminderSchedulesByRule: true }),
) {}
export class DeadlineRuleListItemDto extends createZodDto(deadlineRule) {}
export class NotificationDto extends createZodDto(notification) {}
export class NotificationPageDto extends createZodDto(
  paginated(notification),
) {}
export class CountDto extends createZodDto(
  z.object({ count: z.number().int() }),
) {}

// ───────── Notifikasi BPOM (F3)
export const bpom = z.object({
  id,
  productId: id,
  picUserId: nid,
  bpomPoId: nid,
  notificationNo: ns,
  submittedDate: nts,
  noticeDate: nts,
  issuedDate: nts,
  expiryDate: nts,
  status: z.enum(E.BpomNotificationsStatus),
  product: z.object({
    id,
    productCode: z.string(),
    name: z.string(),
    clientId: id,
    sampleStatus: z.enum(E.ProductsSampleStatus),
    activeBpomId: nid,
  }),
  picUser: z.object({ id, name: z.string() }).nullable(),
  /** Apakah ini pengajuan aktif produknya (`products.active_bpom_id`). */
  isActive: z.boolean().optional(),
  ...audit,
});
export const bpomDetail = bpom.extend({
  isActive: z.boolean(),
  /** Deadline produksi pertama (DL-01) bila sudah dibuat dari tanggal pemberitahuan. */
  firstProductionDeadline: z
    .object({
      id,
      dueDate: ts,
      status: z.enum(E.DeadlinesStatus),
      daysLeft: z.number().int().nullable(),
    })
    .nullable(),
});
export class BpomDto extends createZodDto(bpom) {}
export class BpomDetailDto extends createZodDto(bpomDetail) {}
export class BpomPageDto extends createZodDto(paginated(bpom)) {}

// ───────── Purchase Order (F2)
const dec = z.string(); // uang & qty: string desimal
export const poItem = z.object({
  id,
  poId: id,
  productId: id,
  parentItemId: nid,
  qtyOrdered: dec,
  uom: z.string(),
  unitPrice: z.string().nullable(),
  subtotal: z.string().nullable(),
  tolerancePct: dec,
  plannedProductionDate: nts,
  plannedDeliveryDate: nts,
  qtyDelivered: dec,
  status: z.enum(E.PurchaseOrderItemsStatus),
  ...audit,
});
export const poStage = z.object({
  id,
  masterPoId: id,
  stageNo: z.number().int(),
  plannedQty: dec,
  plannedDate: nts,
  partialPoId: nid,
  status: z.enum(E.ProductionStagesStatus),
  ...audit,
});
export const purchaseOrder = z.object({
  id,
  poNo: z.string(),
  poType: z.enum(E.PurchaseOrdersPoType),
  parentPoId: nid,
  clientId: id,
  projectId: nid,
  agreementId: nid,
  stageNo: z.number().int().nullable(),
  totalValue: dec,
  depositPct: z.string().nullable(),
  dpPct: z.string().nullable(),
  paymentTerms: ns,
  clientSignedDate: nts,
  approvedDate: nts,
  approvalRequestId: nid,
  frozen: z.boolean(),
  status: z.enum(E.PurchaseOrdersStatus),
  legalVerifiedBy: nid,
  legalVerifiedAt: nts,
  opsVerifiedBy: nid,
  opsVerifiedAt: nts,
  client: z.object({ id, legalName: z.string() }),
  ...audit,
});
const verification = z.object({ by: nid, byName: ns, at: ts }).nullable();
export const purchaseOrderDetail = purchaseOrder.extend({
  parentPo: z
    .object({ id, poNo: z.string(), status: z.enum(E.PurchaseOrdersStatus) })
    .nullable(),
  purchaseOrderItemsByPo: z.array(
    poItem.extend({
      product: z.object({ id, name: z.string(), productCode: z.string() }),
    }),
  ),
  productionStagesByMasterPo: z.array(poStage),
  purchaseOrdersByParentPo: z.array(
    z.object({
      id,
      poNo: z.string(),
      status: z.enum(E.PurchaseOrdersStatus),
      stageNo: z.number().int().nullable(),
      totalValue: dec,
    }),
  ),
  documentCount: z.number().int(),
  verifications: z.object({ legal: verification, ops: verification }),
  /** Hanya PO Induk. */
  commitment: z
    .object({ ordered: dec, allocated: dec, remaining: dec })
    .nullable(),
});
export const poCommitment = z.object({
  poId: id,
  frozen: z.boolean(),
  totals: z.object({ ordered: dec, allocated: dec, remaining: dec }),
  items: z.array(
    z.object({
      itemId: id,
      productId: id,
      productName: z.string(),
      uom: z.string(),
      ordered: dec,
      allocated: dec,
      remaining: dec,
    }),
  ),
});
export class PoDto extends createZodDto(purchaseOrder) {}
export class PoDetailDto extends createZodDto(purchaseOrderDetail) {}
export class PoPageDto extends createZodDto(paginated(purchaseOrder)) {}
export class PoItemDto extends createZodDto(poItem) {}
export class PoStageDto extends createZodDto(poStage) {}
export class PoCommitmentDto extends createZodDto(poCommitment) {}

const reportFilter = z.object({
  key: z.enum([
    'from',
    'to',
    'status',
    'picUserId',
    'clientId',
    'party',
    'table',
    'view',
    'itemType',
  ]),
  label: z.string(),
  type: z.enum(['date', 'select', 'user', 'client']),
  options: z
    .array(z.object({ value: z.string(), label: z.string() }))
    .optional(),
});
export class ReportCatalogDto extends createZodDto(
  z.object({
    data: z.array(
      z.object({
        code: z.string(),
        name: z.string(),
        description: z.string(),
        roles: z.array(z.string()),
        filters: z.array(reportFilter),
      }),
    ),
    /** Laporan yang menunggu modulnya dibangun. */
    pending: z.array(
      z.object({ code: z.string(), name: z.string(), needs: z.string() }),
    ),
  }),
) {}
export class ReportResultDto extends createZodDto(
  z.object({
    code: z.string(),
    name: z.string(),
    columns: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        type: z
          .enum(['text', 'date', 'int', 'percent', 'money', 'qty'])
          .optional(),
      }),
    ),
    rows: z.array(
      z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
    ),
    meta: z.object({
      page: z.number(),
      pageSize: z.number(),
      total: z.number(),
    }),
  }),
) {}

const approvalWorkflow = z.object({
  id,
  transactionType: z.string(),
  minValue: ns,
  maxValue: ns,
  mode: z.enum(['salah_satu', 'semua_berurutan']),
  isActive: z.boolean(),
  steps: z.array(
    z.object({
      id,
      stepNo: z.number(),
      stepKind: z.enum(['periksa', 'setujui']),
      roleId: id,
      roleCode: z.string(),
      roleName: z.string(),
    }),
  ),
  /** Permintaan persetujuan yang sedang berjalan memakai alur ini. */
  requestCount: z.number(),
});
export class ApprovalWorkflowDto extends createZodDto(approvalWorkflow) {}
export class ApprovalWorkflowListDto extends createZodDto(
  z.object({
    data: z.array(approvalWorkflow),
    /** Peran yang bisa dipilih pada langkah. */
    roles: z.array(z.object({ id, code: z.string(), name: z.string() })),
  }),
) {}

// ── Keuangan: permintaan invoice, invoice, pembayaran ────────────────────────
export const invoiceRequest = z.object({
  id,
  poId: id,
  requestedBy: id,
  invoiceType: z.enum(E.InvoiceRequestsInvoiceType),
  amount: z.string(),
  billingBasis: ns,
  basisConfirmedBy: nid,
  status: z.enum(E.InvoiceRequestsStatus),
  po: z.object({ id, poNo: z.string(), clientId: id }),
  /** Invoice yang masih berlaku dari permintaan ini (null sebelum diterbitkan). */
  invoice: z
    .object({
      id,
      invoiceNo: z.string(),
      status: z.enum(E.InvoicesStatus),
    })
    .nullable(),
  ...audit,
});
export const invoice = z.object({
  id,
  invoiceNo: z.string(),
  invoiceRequestId: nid,
  poId: id,
  clientId: id,
  invoiceType: z.enum(E.InvoicesInvoiceType),
  amount: z.string(),
  issueDate: nts,
  dueDate: nts,
  sentToClientDate: nts,
  /** Total pembayaran terverifikasi; dihitung sistem. */
  paidAmount: z.string(),
  outstanding: z.string(),
  status: z.enum(E.InvoicesStatus),
  issuedBy: nid,
  /** Dihitung sistem: lewat jatuh tempo dan belum lunas atau batal. */
  isOverdue: z.boolean(),
  po: z.object({ id, poNo: z.string() }),
  client: z.object({ id, legalName: z.string() }),
  ...audit,
});
export const payment = z.object({
  id,
  invoiceId: id,
  amount: z.string(),
  paymentDate: ts,
  proofDocId: nid,
  inputBy: nid,
  verifiedBy: nid,
  verifiedAt: nts,
  status: z.enum(E.PaymentsStatus),
  invoice: z.object({
    id,
    invoiceNo: z.string(),
    invoiceType: z.enum(E.InvoicesInvoiceType),
    amount: z.string(),
    outstanding: z.string(),
    status: z.enum(E.InvoicesStatus),
  }),
  ...audit,
});
export const deposit = z.object({
  id,
  masterPoId: id,
  invoiceId: nid,
  /** Nilai Deposit (30% PO Induk), dicatat terpisah dari pembayaran tahap (BR-11). */
  amount: z.string(),
  receivedDate: nts,
  status: z.enum(E.DepositsStatus),
  commitmentCompletedDate: nts,
  /** Batas pengembalian (DL-04, 7 Hari Kerja); dihitung sistem. */
  refundDueDate: nts,
  decisionApprovalId: nid,
  /** Dihitung sistem: siap kembali dan lewat batas pengembalian. */
  isRefundOverdue: z.boolean(),
  masterPo: z.object({
    id,
    poNo: z.string(),
    status: z.string(),
    clientId: id,
  }),
  client: z.object({ id, legalName: z.string() }),
  invoice: z
    .object({ id, invoiceNo: z.string(), status: z.string() })
    .nullable(),
  approval: z
    .object({
      id,
      status: z.string(),
      currentStep: z.number().int().nullable(),
    })
    .nullable(),
  transfers: z.array(
    z.object({
      id,
      txnType: z.string(),
      amount: z.string(),
      txnDate: z.string(),
      proofDocId: nid,
    }),
  ),
  /** Syarat pengembalian (BR-12); hanya pada detail. */
  settlement: z
    .object({
      commitmentCompleted: z.boolean(),
      unpaidInvoiceCount: z.number().int(),
      openRequestCount: z.number().int(),
    })
    .optional(),
  ...audit,
});
export const mySignature = z.object({
  canSign: z.boolean(),
  imagePng: nid,
});
export const documentSignature = z.object({
  id,
  documentId: id,
  sourceVersionNo: z.number().int(),
  signedVersionNo: z.number().int(),
  signerId: id,
  signerName: z.string(),
  signerRole: z.string(),
  reason: ns,
  signedAt: ts,
  verifyToken: z.string(),
  verifyUrl: z.string(),
});
export const signatureVerification = z.object({
  /** true bila isi berkas masih sama dengan saat ditandatangani. */
  valid: z.boolean(),
  integrity: z.enum(['sesuai', 'berubah', 'tidak_dapat_diperiksa']),
  documentName: z.string(),
  documentType: ns,
  versionNo: z.number().int(),
  isLatestVersion: z.boolean(),
  signerName: z.string(),
  signerRole: z.string(),
  signedAt: ts,
  sha256: z.string(),
});
export class MySignatureDto extends createZodDto(mySignature) {}
export class DocumentSignatureDto extends createZodDto(documentSignature) {}
export class SignatureVerificationDto extends createZodDto(
  signatureVerification,
) {}
// ───────── Peran dan izin modul (FR-UA-03)
export const rolePermission = z.object({
  module: z.string(),
  action: z.enum([
    'view',
    'manage',
    'verify',
    'approve',
    'submit',
    'delegate',
    'menu',
  ]),
  scope: z.enum(['all', 'own', 'assigned']),
});
export const roleWithPermissions = z.object({
  id,
  code: z.string(),
  name: z.string(),
  rolePermissionsByRole: z.array(rolePermission),
  ...audit,
});
export class RoleWithPermissionsDto extends createZodDto(roleWithPermissions) {}
export const setPermissionsResult = z.object({
  roleId: id,
  count: z.number().int(),
});
export class SetPermissionsResultDto extends createZodDto(
  setPermissionsResult,
) {}

// ───────── Communication Log manual (FR-CM-01)
export const communicationLog = z.object({
  id,
  clientId: nid,
  contactId: nid,
  channelId: id,
  channel: z.object({ id, kind: z.enum(E.CommunicationChannelsKind) }),
  direction: z.enum(E.CommunicationLogsDirection),
  topic: z.enum(E.CommunicationLogsTopic),
  /** Waktu komunikasi terjadi. */
  occurredAt: ts,
  userId: nid,
  subject: ns,
  summary: z.string(),
  entityType: ns,
  entityId: nid,
  followUpTaskId: nid,
  client: z.object({ id, legalName: z.string() }).nullable(),
  contact: z.object({ id, name: z.string() }).nullable(),
  /** Pencatat. */
  user: z.object({ id, name: z.string() }).nullable(),
  attachments: z.array(z.object({ id, name: z.string() })),
  followUpTask: z
    .object({
      id,
      title: z.string(),
      status: z.string(),
      picUserId: nid,
      /** Batas dari SLA-11 bila aturan aktif; null bila tanpa deadline. */
      dueDate: nts,
    })
    .nullable(),
  ...audit,
});
export class CommunicationLogDto extends createZodDto(communicationLog) {}
export class CommunicationLogPageDto extends createZodDto(
  paginated(communicationLog),
) {}

// ───────── Komplain (FR-CP-01)
export const complaint = z.object({
  id,
  ticketNo: z.string(),
  clientId: id,
  poId: nid,
  batchId: nid,
  deliveryId: nid,
  type: z.enum(E.ComplaintsType),
  /** Tanggal klien menyampaikan keluhan. */
  reportedDate: ts,
  /** Dihitung sistem. Hanya bermakna untuk jenis terlihat: false = dilaporkan setelah batas klaim DL-05. */
  withinClaimWindow: z.boolean(),
  status: z.enum(E.ComplaintsStatus),
  description: z.string(),
  resolution: ns,
  resolvedDate: nts,
  client: z.object({ id, legalName: z.string() }),
  po: z.object({ id, poNo: z.string() }).nullable(),
  batch: z.object({ id, batchNo: z.string() }).nullable(),
  delivery: z.object({ id, status: z.string() }).nullable(),
  /** Batas klaim dari penyerahan terkait (DL-05); null bila tanpa penyerahan. */
  claimDueDate: nts,
  isOpen: z.boolean(),
  ...audit,
});
export class ComplaintDto extends createZodDto(complaint) {}
export class ComplaintPageDto extends createZodDto(paginated(complaint)) {}

// ───────── Surat/peristiwa hukum (BRD §27, §35)
export const legalNotice = z.object({
  id,
  agreementId: id,
  noticeType: z.enum(E.LegalNoticesNoticeType),
  typeLabel: z.string(),
  status: z.enum(E.LegalNoticesStatus),
  description: z.string(),
  /** Teguran diterima / Force Majeure terjadi / pemberitahuan pengakhiran. Dasar deadline (BR-05). */
  eventDate: nts,
  /** Pengakhiran: tanggal efektif (diisi atau dihitung dari pemberitahuan + masa DL-07). */
  effectiveDate: nts,
  inventoryDate: nts,
  resolution: ns,
  resolvedDate: nts,
  picUserId: id,
  approvalRequestId: nid,
  agreement: z.object({
    id,
    agreementNo: z.string(),
    project: z.object({
      id,
      clientId: id,
      client: z.object({ legalName: z.string() }),
    }),
  }),
  picUser: z.object({ id, name: z.string() }),
  approvalRequest: z
    .object({
      id,
      status: z.string(),
      currentStep: z.number().int().nullable(),
    })
    .nullable(),
  isOpen: z.boolean(),
  /** Deadline yang dibuka dari peristiwa ini (DL-10, DL-08, atau DL-06). */
  deadline: z
    .object({ ruleCode: z.string(), dueDate: ts, status: z.string() })
    .nullable(),
  /** Pengakhiran: masa pemberitahuan minimum (DL-07), hari kalender. */
  noticeDays: z.number().int().nullable(),
  /** Force Majeure berjalan: jumlah hari sejak terjadi. */
  fmDaysRunning: z.number().int().nullable(),
  /** FM lebih lama dari batas DL-09: hak pengakhiran muncul (pemicu, bukan tenggat). */
  terminationRightTriggered: z.boolean(),
  /** Pengakhiran: PO yang masih berjalan dan invoice belum lunas (BRD §35). Hanya pada detail. */
  obligations: z
    .object({
      openPurchaseOrders: z.array(
        z.object({ id, poNo: z.string(), status: z.string() }),
      ),
      unpaidInvoices: z.array(
        z.object({
          id,
          invoiceNo: z.string(),
          status: z.string(),
          outstanding: z.string(),
        }),
      ),
    })
    .nullable(),
  ...audit,
});
export class LegalNoticeDto extends createZodDto(legalNotice) {}
export class LegalNoticePageDto extends createZodDto(paginated(legalNotice)) {}

// ───────── Penyerahan dan serah terima (FR-DL-01/02)
export const delivery = z.object({
  id,
  poId: id,
  method: z.enum(E.DeliveriesMethod),
  plannedDate: nts,
  location: ns,
  status: z.enum(E.DeliveriesStatus),
  po: z.object({
    id,
    poNo: z.string(),
    status: z.string(),
    poType: z.string(),
    clientId: id,
    client: z.object({ id, legalName: z.string() }),
  }),
  items: z.array(
    z.object({
      id,
      deliveryId: id,
      poItemId: id,
      batchId: id,
      qty: z.string(),
      batchNo: z.string(),
      batchStatus: z.string(),
      batchQtyActual: ns,
      qtyOrdered: z.string(),
      uom: z.string(),
    }),
  ),
  /** BA Serah Terima. Tanggal terima menjadi dasar batas klaim (DL-05). */
  handover: z
    .object({
      id,
      deliveryId: id,
      receivedDate: ts,
      receiverName: ns,
      baDocId: nid,
    })
    .nullable(),
  /** Batas klaim 7 Hari Kalender sejak tanggal terima; null bila belum diterima. */
  claimDeadline: z.object({ dueDate: ts, status: z.string() }).nullable(),
  ...audit,
});
export class DeliveryDto extends createZodDto(delivery) {}
export class DeliveryPageDto extends createZodDto(paginated(delivery)) {}

export const reconciliation = z.object({
  id,
  poId: id,
  batchId: nid,
  depositId: nid,
  reconType: z.enum(E.ReconciliationsReconType),
  calculationBasis: ns,
  qtyInitial: ns,
  qtyActual: ns,
  /** Dihitung sistem: qty aktual dikurangi qty awal. */
  qtyDiff: ns,
  adjustmentValue: ns,
  approvalRequestId: nid,
  settledDate: nts,
  status: z.enum(E.ReconciliationsStatus),
  po: z.object({
    id,
    poNo: z.string(),
    status: z.string(),
    parentPoId: nid,
    clientId: id,
  }),
  client: z.object({ id, legalName: z.string() }),
  deposit: z.object({ id, status: z.string(), amount: z.string() }).nullable(),
  approval: z
    .object({
      id,
      status: z.string(),
      currentStep: z.number().int().nullable(),
    })
    .nullable(),
  transactions: z.array(
    z.object({
      id,
      txnType: z.string(),
      amount: z.string(),
      txnDate: z.string(),
      proofDocId: nid,
    }),
  ),
  ...audit,
});
export const readinessCheckItem = z.object({
  id,
  templateItemId: id,
  code: ns,
  label: z.string(),
  autoEvent: ns,
  isRequired: z.boolean(),
  evidenceRequired: z.boolean(),
  isMet: z.boolean(),
  source: z.enum(E.ReadinessChecksSource),
  /** Tanggal peristiwa terpenuhinya prasyarat. */
  metAt: nts,
  evidenceDocId: nid,
  /** false = dihitung sistem dari modul lain dan tidak bisa dicentang manual. */
  canSetManually: z.boolean(),
});
export const productionRecord = z.object({
  id,
  poItemId: id,
  checklistTemplateId: nid,
  readiness: z.enum(E.ProductionRecordsReadiness),
  /** Tanggal prasyarat terakhir terpenuhi; titik mulai 30 Hari Kerja. */
  readyAt: nts,
  targetFinish: nts,
  actualFinish: nts,
  status: z.enum(E.ProductionRecordsStatus),
  delayReasonId: nid,
  poItem: z.object({
    id,
    qtyOrdered: z.string(),
    uom: z.string(),
    status: z.string(),
  }),
  po: z.object({
    id,
    poNo: z.string(),
    poType: z.string(),
    status: z.string(),
  }),
  client: z.object({ id, legalName: z.string() }),
  product: z.object({ id, name: z.string(), productCode: z.string() }),
  checks: z.array(readinessCheckItem),
  summary: z.object({
    required: z.number().int(),
    met: z.number().int(),
  }),
  batches: z.array(
    z.object({
      id,
      batchNo: z.string(),
      qtyPlanned: z.string(),
      qtyActual: ns,
      status: z.enum(E.ProductionBatchesStatus),
      productionDate: nts,
    }),
  ),
  /** Ringkasan qty dari Batch (FR-OP-04): kekurangan → rekonsiliasi, kelebihan → persetujuan klien (BR-08). */
  quantities: z.object({
    ordered: z.string(),
    planned: z.string(),
    actual: z.string(),
    shortage: z.string(),
    excess: z.string(),
    tolerancePct: z.string(),
    outsideTolerance: z.boolean(),
    excessApproved: z.boolean(),
  }),
  /** Alasan kemasan khusus belum boleh produksi (BR-04); null bila tidak ada. */
  packagingIssue: ns,
  /** Deadline 30 Hari Kerja (DL-02/DL-03) setelah siap produksi; dihitung sistem. */
  deadline: z
    .object({
      ruleCode: z.string(),
      dueDate: ts,
      status: z.string(),
      daysLeft: z.number().int().nullable(),
    })
    .nullable(),
  ...audit,
});
export const qcRecord = z.object({
  id,
  batchId: id,
  attemptNo: z.number().int(),
  qcDate: nts,
  result: ns,
  status: z.enum(E.QcRecordsStatus),
  resultDocId: nid,
  batch: z.object({
    id,
    batchNo: z.string(),
    status: z.enum(E.ProductionBatchesStatus),
  }),
  ...audit,
});
export const retainedSample = z.object({
  id,
  batchId: id,
  qty: z.string(),
  locationId: nid,
  retainUntil: nts,
  batch: z.object({ id, batchNo: z.string() }),
  ...audit,
});
export const productionBatch = z.object({
  id,
  batchNo: z.string(),
  productionRecordId: id,
  productId: id,
  qtyPlanned: z.string(),
  qtyActual: ns,
  productionDate: nts,
  status: z.enum(E.ProductionBatchesStatus),
  deviationNotes: ns,
  excessClientApproved: z.boolean(),
  delayReasonId: nid,
  delayNote: ns,
  delayReason: z
    .object({ id, name: z.string(), requiresNote: z.boolean() })
    .nullable(),
  recordStatus: z.enum(E.ProductionRecordsStatus),
  po: z.object({ id, poNo: z.string() }),
  client: z.object({ id, legalName: z.string() }),
  product: z.object({ id, name: z.string(), productCode: z.string() }),
  qcRecords: z.array(
    z.object({
      id,
      attemptNo: z.number().int(),
      status: z.enum(E.QcRecordsStatus),
      qcDate: nts,
      result: ns,
      resultDocId: nid,
    }),
  ),
  retainedSamples: z.array(
    z.object({ id, qty: z.string(), retainUntil: nts, locationId: nid }),
  ),
  /** Komplain yang terhubung ke Batch ini (FR-CP-01: tampil di riwayat Batch). */
  complaints: z.array(
    z.object({
      id,
      ticketNo: z.string(),
      type: z.enum(E.ComplaintsType),
      status: z.enum(E.ComplaintsStatus),
      reportedDate: ts,
    }),
  ),
  ...audit,
});
export class ProductionRecordDto extends createZodDto(productionRecord) {}
export class ProductionBatchDto extends createZodDto(productionBatch) {}
export class ProductionBatchPageDto extends createZodDto(
  paginated(productionBatch),
) {}
export class QcRecordDto extends createZodDto(qcRecord) {}
export class QcRecordPageDto extends createZodDto(paginated(qcRecord)) {}
export class RetainedSampleDto extends createZodDto(retainedSample) {}
export class RetainedSamplePageDto extends createZodDto(
  paginated(retainedSample),
) {}
export class ProductionRecordPageDto extends createZodDto(
  paginated(productionRecord),
) {}
export class ReconciliationDto extends createZodDto(reconciliation) {}
export class ReconciliationPageDto extends createZodDto(
  paginated(reconciliation),
) {}
export class DepositDto extends createZodDto(deposit) {}
export class DepositPageDto extends createZodDto(paginated(deposit)) {}
export class InvoiceRequestDto extends createZodDto(invoiceRequest) {}
export class InvoiceRequestPageDto extends createZodDto(
  paginated(invoiceRequest),
) {}
export class InvoiceDto extends createZodDto(invoice) {}
export class InvoicePageDto extends createZodDto(paginated(invoice)) {}
export class PaymentDto extends createZodDto(payment) {}
export class PaymentPageDto extends createZodDto(paginated(payment)) {}

// ---- Persediaan (F4-c) ----
const stockSummary = z.object({
  /** Fisik: jumlah semua lot. */
  physical: z.string(),
  allocated: z.string(),
  /** Tersedia: hanya lot lulus mutu dan belum kedaluwarsa, setelah dikurangi alokasi. */
  available: z.string(),
});
export const supplier = z.object({
  id,
  name: z.string(),
  contact: ns,
  ...audit,
});
export const inventoryLocation = z.object({
  id,
  code: z.string(),
  name: z.string(),
  ...audit,
});
export const rawMaterial = z.object({
  id,
  code: z.string(),
  name: z.string(),
  category: ns,
  specification: ns,
  uom: z.string(),
  defaultSupplierId: nid,
  minStock: ns,
  stock: stockSummary,
  ...audit,
});
export const packagingItem = z.object({
  id,
  code: z.string(),
  name: z.string(),
  packagingType: ns,
  size: ns,
  supplierId: nid,
  isClientSpecific: z.boolean(),
  clientId: nid,
  productId: nid,
  minStock: ns,
  imageDocId: nid,
  stock: stockSummary,
  ...audit,
});
export const inventoryLot = z.object({
  id,
  itemType: z.enum(E.InventoryBatchesItemType),
  itemId: id,
  supplierLotNo: ns,
  receivedDate: ts,
  expiryDate: nts,
  locationId: nid,
  qtyOnHand: z.string(),
  qtyAllocated: z.string(),
  /** Fisik dikurangi teralokasi (turunan, dihitung sistem). */
  qtyAvailable: z.string(),
  qualityStatus: z.enum(E.InventoryBatchesQualityStatus),
  isExpired: z.boolean(),
  item: z.object({ id, code: z.string(), name: z.string(), uom: z.string() }),
  location: z.object({ id, code: z.string(), name: z.string() }).nullable(),
  ...audit,
});
export const inventoryTransaction = z.object({
  id,
  inventoryBatchId: id,
  txnDate: ts,
  txnType: z.enum(E.InventoryTransactionsTxnType),
  /** Bertanda: + menambah, − mengurangi. */
  qty: z.string(),
  uom: z.string(),
  poId: nid,
  productionBatchId: nid,
  picUserId: nid,
  evidenceDocId: nid,
  notes: ns,
  createdAt: ts,
  createdBy: nid,
});
export const stockAllocation = z.object({
  id,
  inventoryBatchId: id,
  poItemId: id,
  qty: z.string(),
  status: z.enum(E.StockAllocationsStatus),
  ...audit,
});
export class SupplierDto extends createZodDto(supplier) {}
export class SupplierPageDto extends createZodDto(paginated(supplier)) {}
export class InventoryLocationDto extends createZodDto(inventoryLocation) {}
export class InventoryLocationPageDto extends createZodDto(
  paginated(inventoryLocation),
) {}
export class RawMaterialDto extends createZodDto(rawMaterial) {}
export class RawMaterialPageDto extends createZodDto(paginated(rawMaterial)) {}
export class PackagingItemDto extends createZodDto(packagingItem) {}
export class PackagingItemPageDto extends createZodDto(
  paginated(packagingItem),
) {}
export class InventoryLotDto extends createZodDto(inventoryLot) {}
export class InventoryLotPageDto extends createZodDto(
  paginated(inventoryLot),
) {}
export class InventoryTransactionPageDto extends createZodDto(
  paginated(inventoryTransaction),
) {}
export class StockAllocationDto extends createZodDto(stockAllocation) {}
export class StockAllocationPageDto extends createZodDto(
  paginated(stockAllocation),
) {}

// ---- Persediaan bagian 2 (F4-c): BOM, material-check, Purchase Request, stock opname, peringatan ----
const itemRef = z.object({
  id,
  code: z.string(),
  name: z.string(),
  uom: z.string(),
});
const itemTypeEnum = z.enum(E.InventoryBatchesItemType);
export const productBom = z.object({
  productId: id,
  lines: z.array(
    z.object({
      id,
      itemType: z.enum(E.ProductBomsItemType),
      itemId: id,
      qtyPerUnit: z.string(),
      uom: z.string(),
      item: itemRef,
    }),
  ),
});
const materialStatus = z.enum([
  'siap_digunakan',
  'tersedia',
  'menunggu_penerimaan',
  'tidak_cukup',
  'perlu_pembelian',
]);
export const allocationTargets = z.object({
  items: z.array(
    z.object({
      poItemId: id,
      po: z.object({ id, poNo: z.string() }),
      product: z.object({ id, productCode: z.string(), name: z.string() }),
      qtyOrdered: z.string(),
      uom: z.string(),
      /** Kebutuhan item ini dari BOM (qty per unit × qty pesanan). */
      required: z.string(),
      /** Total yang sudah dialokasikan dari semua lot ke item PO ini. */
      allocated: z.string(),
      /** Sisa kebutuhan = kebutuhan − teralokasi (minimum 0). */
      remaining: z.string(),
    }),
  ),
});
export const materialCheck = z.object({
  poItemId: id,
  po: z.object({ id, poNo: z.string(), status: z.string() }),
  product: z.object({ id, productCode: z.string(), name: z.string() }),
  qtyOrdered: z.string(),
  /** `bom_belum_ada` bila produk belum punya BOM; kebutuhan tidak dapat dihitung. */
  status: z.union([materialStatus, z.literal('bom_belum_ada')]),
  lines: z.array(
    z.object({
      itemType: itemTypeEnum,
      itemId: id,
      item: itemRef,
      qtyPerUnit: z.string(),
      required: z.string(),
      used: z.string(),
      physical: z.string(),
      allocatedToItem: z.string(),
      freeAvailable: z.string(),
      quarantine: z.string(),
      onOrder: z.string(),
      proposed: z.string(),
      shortage: z.string(),
      status: materialStatus,
      suggestedQty: ns,
    }),
  ),
  /** Isi siap kirim ke `POST /purchase-requests` bila ada kekurangan yang belum punya PR. */
  suggestedPurchaseRequest: z
    .object({
      poItemId: id,
      items: z.array(
        z.object({ itemType: itemTypeEnum, itemId: id, qty: z.string() }),
      ),
    })
    .nullable(),
});
export const purchaseRequest = z.object({
  id,
  prNo: z.string(),
  requestedBy: id,
  poItemId: nid,
  approvalRequestId: nid,
  status: z.enum(E.PurchaseRequestsStatus),
  ...audit,
  poNo: ns,
  approval: z
    .object({
      id,
      status: z.string(),
      currentStep: z.number().int().nullable(),
    })
    .nullable(),
  items: z.array(
    z.object({
      id,
      itemType: itemTypeEnum,
      itemId: id,
      qty: z.string(),
      item: itemRef,
    }),
  ),
});
export const stockOpname = z.object({
  id,
  opnameDate: ts,
  locationId: nid,
  approvalRequestId: nid,
  status: z.enum(E.StockOpnameStatus),
  ...audit,
  location: z.object({ id, code: z.string(), name: z.string() }).nullable(),
  approval: z
    .object({
      id,
      status: z.string(),
      currentStep: z.number().int().nullable(),
    })
    .nullable(),
  lines: z.array(
    z.object({
      id,
      inventoryBatchId: id,
      supplierLotNo: ns,
      item: itemRef.nullable(),
      qtySystem: z.string(),
      qtyCounted: ns,
      /** Dihitung sistem: hasil hitung − saldo sistem. */
      variance: ns,
    }),
  ),
});
export const stockAlerts = z.object({
  generatedAt: z.string(),
  alerts: z.array(
    z.object({
      type: z.enum([
        'below_min',
        'insufficient_for_plan',
        'expiring_soon',
        'expired_with_stock',
        'unused_special_packaging',
      ]),
      severity: z.enum(['peringatan', 'kritis']),
      message: z.string(),
      ref: z.object({ type: z.string(), id: z.string() }),
      detail: z.record(z.string(), z.string().nullable()),
    }),
  ),
});
export class ProductBomDto extends createZodDto(productBom) {}
export class AllocationTargetsDto extends createZodDto(allocationTargets) {}
export class MaterialCheckDto extends createZodDto(materialCheck) {}
export class PurchaseRequestDto extends createZodDto(purchaseRequest) {}
export class PurchaseRequestPageDto extends createZodDto(
  paginated(purchaseRequest),
) {}
export class StockOpnameDto extends createZodDto(stockOpname) {}
export class StockOpnamePageDto extends createZodDto(paginated(stockOpname)) {}
export class StockAlertsDto extends createZodDto(stockAlerts) {}

export const packagingOption = z.object({
  id,
  code: z.string(),
  name: z.string(),
  packagingType: ns,
  size: ns,
  isClientSpecific: z.boolean(),
  hasImage: z.boolean(),
});
export class PackagingOptionDto extends createZodDto(packagingOption) {}
export const packagingImageUrl = z.object({ url: z.string() });
export class PackagingImageUrlDto extends createZodDto(packagingImageUrl) {}
