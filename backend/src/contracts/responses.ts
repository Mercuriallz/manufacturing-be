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
export class TaskDto extends createZodDto(task) {}
export class TaskDetailDto extends createZodDto(taskDetail) {}
export class TaskPageDto extends createZodDto(paginated(task)) {}
export class AgreementDto extends createZodDto(agreement) {}
export class AgreementDetailDto extends createZodDto(agreementDetail) {}
export class AgreementPageDto extends createZodDto(paginated(agreement)) {}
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

// ───────── Dashboard
export const DASHBOARD_ATTENTION_KINDS = [
  'task_overdue',
  'agreement_review',
  'agreement_expiring',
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
