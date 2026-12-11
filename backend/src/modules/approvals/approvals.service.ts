import { Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import type { ListApprovalsDto } from './approvals.dto';

/** Status request yang masih menunggu keputusan. */
export const OPEN_APPROVAL_STATUSES = [
  'diajukan',
  'menunggu_periksa',
  'menunggu_setuju',
];

export type ApprovalDecision = 'setuju' | 'tolak' | 'revisi';
export type ApprovalOutcome = 'approved' | 'pending' | 'rejected' | 'revision';

const ENTITY_LABELS: Record<string, string> = {
  agreements: 'Perjanjian',
  purchase_orders: 'PO',
};

/**
 * Approval Workflow (BE spec §8, BR-16). Matriks approval adalah konfigurasi (`approval_workflows`), bukan konstanta.
 * Entitas sumber memanggil `submit`/`decide` DI DALAM transaksi transisinya, sehingga keputusan approval dan perubahan
 * status entitas selalu atomik (tidak ada status "disetujui" tanpa catatan siapa yang menyetujui).
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  /** Buka request baru. Request terbuka sebelumnya untuk entitas yang sama dibatalkan (pengajuan ulang setelah revisi). */
  async submit(
    tx: DbTx,
    input: {
      transactionType: string;
      entityType: string;
      entityId: bigint;
      proposerId: bigint;
      amount?: Prisma.Decimal | null;
    },
  ) {
    const amount = input.amount ?? null;
    const workflow = await tx.approvalWorkflow.findFirst({
      where: {
        transactionType: input.transactionType,
        isActive: true,
        deletedAt: null,
        AND: [
          {
            OR: [
              { minValue: null },
              ...(amount ? [{ minValue: { lte: amount } }] : []),
            ],
          },
          {
            OR: [
              { maxValue: null },
              ...(amount ? [{ maxValue: { gte: amount } }] : []),
            ],
          },
        ],
      },
      include: {
        approvalWorkflowStepsByWorkflow: {
          where: { deletedAt: null },
          orderBy: { stepNo: 'asc' },
        },
      },
      orderBy: { id: 'desc' },
    });
    const first = workflow?.approvalWorkflowStepsByWorkflow[0];
    if (!workflow || !first)
      throw new BusinessRuleError(
        'APPROVAL_WORKFLOW_MISSING',
        'Alur persetujuan untuk jenis transaksi ini belum dikonfigurasi.',
        [
          {
            code: 'APPROVAL_WORKFLOW_MISSING',
            message: `Belum ada alur persetujuan aktif untuk "${input.transactionType}". Hubungi Direktur.`,
          },
        ],
      );

    await tx.approvalRequest.updateMany({
      where: {
        entityType: input.entityType,
        entityId: input.entityId,
        status: { in: OPEN_APPROVAL_STATUSES },
        deletedAt: null,
      },
      data: { status: 'batal' },
    });
    const request = await tx.approvalRequest.create({
      data: {
        workflowId: workflow.id,
        entityType: input.entityType,
        entityId: input.entityId,
        amount,
        proposerId: input.proposerId,
        currentStep: first.stepNo,
        status:
          first.stepKind === 'periksa' ? 'menunggu_periksa' : 'menunggu_setuju',
        requestedAt: this.clock.now(),
      },
    });
    await this.activity.record(
      {
        entityType: 'approval_requests',
        entityId: request.id,
        action: 'approval.submitted',
        after: {
          entityType: input.entityType,
          entityId: String(input.entityId),
          status: request.status,
        },
      },
      tx,
    );
    return request;
  }

  /**
   * Catat keputusan pada request terbuka milik entitas. Menegakkan BR-16 dan kecocokan peran dengan langkah aktif.
   * Mengembalikan `outcome`; entitas sumber hanya boleh mengubah statusnya bila `approved` / `rejected` / `revision`.
   */
  async decide(
    tx: DbTx,
    input: {
      entityType: string;
      entityId: bigint;
      decision: ApprovalDecision;
      notes?: string;
      user: AuthUser;
    },
  ): Promise<{ outcome: ApprovalOutcome; requestId: bigint }> {
    const request = await tx.approvalRequest.findFirst({
      where: {
        entityType: input.entityType,
        entityId: input.entityId,
        status: { in: OPEN_APPROVAL_STATUSES },
        deletedAt: null,
      },
      orderBy: { id: 'desc' },
      include: {
        workflow: {
          include: {
            approvalWorkflowStepsByWorkflow: {
              where: { deletedAt: null },
              orderBy: { stepNo: 'asc' },
            },
          },
        },
        approvalRecordsByApprovalRequest: { where: { deletedAt: null } },
      },
    });
    const reject = (code: string, message: string) =>
      new BusinessRuleError(code, message, [
        {
          code,
          message,
          ref: { type: input.entityType, id: String(input.entityId) },
        },
      ]);
    if (!request)
      throw reject(
        'APPROVAL_REQUEST_MISSING',
        'Tidak ada permintaan persetujuan yang sedang menunggu untuk data ini.',
      );

    const steps = request.workflow.approvalWorkflowStepsByWorkflow;
    const step = steps.find((s) => s.stepNo === request.currentStep);
    if (!step)
      throw reject(
        'APPROVAL_STEP_MISSING',
        'Langkah persetujuan aktif tidak ditemukan.',
      );

    // BR-16: pengusul atau pemeriksa pada permintaan yang sama tidak boleh menjadi penyetuju.
    if (request.proposerId === input.user.id)
      throw reject(
        'SELF_APPROVAL_FORBIDDEN',
        'Pengusul tidak boleh memutuskan permintaan yang diajukannya sendiri (pemisahan tugas).',
      );
    const alreadyChecked = request.approvalRecordsByApprovalRequest.some(
      (r) => r.actorId === input.user.id && r.decision === 'periksa_ok',
    );
    if (step.stepKind === 'setujui' && alreadyChecked)
      throw reject(
        'CHECKER_CANNOT_APPROVE',
        'Pemeriksa tidak boleh menjadi penyetuju pada permintaan yang sama (pemisahan tugas).',
      );
    if (!input.user.roleIds.includes(step.roleId))
      throw reject(
        'APPROVAL_ROLE_MISMATCH',
        'Peran Anda tidak berwenang memutuskan langkah persetujuan ini.',
      );

    const now = this.clock.now();
    const recorded =
      input.decision === 'setuju' && step.stepKind === 'periksa'
        ? 'periksa_ok'
        : input.decision;
    await tx.approvalRecord.create({
      data: {
        approvalRequestId: request.id,
        stepNo: step.stepNo,
        actorId: input.user.id,
        decision: recorded,
        notes: input.notes,
        decidedAt: now,
      },
    });

    let outcome: ApprovalOutcome;
    let status: string;
    let currentStep: number | null = request.currentStep;
    if (input.decision === 'tolak') {
      outcome = 'rejected';
      status = 'ditolak';
    } else if (input.decision === 'revisi') {
      outcome = 'revision';
      status = 'revisi';
    } else {
      const next = steps.find((s) => s.stepNo > step.stepNo);
      if (next && request.workflow.mode === 'semua_berurutan') {
        outcome = 'pending';
        currentStep = next.stepNo;
        status =
          next.stepKind === 'periksa' ? 'menunggu_periksa' : 'menunggu_setuju';
      } else if (step.stepKind === 'periksa') {
        // mode salah_satu: pemeriksaan saja belum memutuskan; lanjut ke langkah setujui berikutnya.
        const approver = steps.find(
          (s) => s.stepNo > step.stepNo && s.stepKind === 'setujui',
        );
        if (!approver)
          throw reject('APPROVAL_STEP_MISSING', 'Langkah setujui tidak ada.');
        outcome = 'pending';
        currentStep = approver.stepNo;
        status = 'menunggu_setuju';
      } else {
        outcome = 'approved';
        status = 'disetujui';
      }
    }
    const final = outcome !== 'pending';
    await tx.approvalRequest.update({
      where: { id: request.id },
      data: { status, currentStep, decidedAt: final ? now : null },
    });
    await this.activity.record(
      {
        entityType: 'approval_requests',
        entityId: request.id,
        action: `approval.${recorded}`,
        before: { status: request.status },
        after: { status },
        note: input.notes,
      },
      tx,
    );
    return { outcome, requestId: request.id };
  }

  /** Request terbuka yang bisa diputuskan user ini sekarang (peran cocok dengan langkah aktif, bukan pengusul). */
  actionableWhere(user: AuthUser): Prisma.ApprovalRequestWhereInput {
    return {
      status: { in: OPEN_APPROVAL_STATUSES },
      proposerId: { not: user.id },
      workflow: {
        approvalWorkflowStepsByWorkflow: {
          some: { deletedAt: null, roleId: { in: user.roleIds } },
        },
      },
    };
  }

  private async decorate(
    rows: Array<
      Prisma.ApprovalRequestGetPayload<{
        include: {
          workflow: { include: { approvalWorkflowStepsByWorkflow: true } };
          proposer: { select: { id: true; name: true } };
        };
      }>
    >,
    user: AuthUser,
  ) {
    const idsOf = (type: string) =>
      rows.filter((r) => r.entityType === type).map((r) => r.entityId);
    const [agreements, pos] = await Promise.all([
      idsOf('agreements').length
        ? this.prisma.client.agreement.findMany({
            where: { id: { in: idsOf('agreements') } },
            select: { id: true, agreementNo: true },
          })
        : [],
      idsOf('purchase_orders').length
        ? this.prisma.client.purchaseOrder.findMany({
            where: { id: { in: idsOf('purchase_orders') } },
            select: { id: true, poNo: true },
          })
        : [],
    ]);
    const labels: Record<string, Map<bigint, string>> = {
      agreements: new Map(agreements.map((a) => [a.id, a.agreementNo])),
      purchase_orders: new Map(pos.map((p) => [p.id, p.poNo])),
    };
    return rows.map((r) => {
      const step = r.workflow.approvalWorkflowStepsByWorkflow.find(
        (s) => !s.deletedAt && s.stepNo === r.currentStep,
      );
      const open = OPEN_APPROVAL_STATUSES.includes(r.status);
      const { workflow, proposer, ...rest } = r;
      return {
        ...rest,
        transactionType: workflow.transactionType,
        entityLabel: `${ENTITY_LABELS[r.entityType] ?? r.entityType} ${
          labels[r.entityType]?.get(r.entityId) ?? `#${r.entityId}`
        }`,
        proposerName: proposer.name,
        stepKind: step?.stepKind ?? null,
        canDecide:
          open &&
          r.proposerId !== user.id &&
          !!step &&
          user.roleIds.includes(step.roleId),
      };
    });
  }

  private readonly include = {
    workflow: { include: { approvalWorkflowStepsByWorkflow: true } },
    proposer: { select: { id: true, name: true } },
  } as const;

  /** Approval Inbox. `scope=actionable` = menunggu keputusan saya; `open`/`decided`/`all` memfilter status. */
  async list(q: ListApprovalsDto, ability: AppAbility, user: AuthUser) {
    const filters: Prisma.ApprovalRequestWhereInput[] = [
      accessibleWhere(ability, 'read', 'ApprovalRequest'),
    ];
    if (q.scope === 'actionable') filters.push(this.actionableWhere(user));
    else if (q.scope === 'open')
      filters.push({ status: { in: OPEN_APPROVAL_STATUSES } });
    else if (q.scope === 'decided')
      filters.push({ status: { notIn: OPEN_APPROVAL_STATUSES } });
    if (q.entityType) filters.push({ entityType: q.entityType });
    if (q.entityId) filters.push({ entityId: BigInt(q.entityId) });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.approvalRequest.findMany({
        where,
        include: this.include,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.approvalRequest.count({ where }),
    ]);
    return paginated(await this.decorate(rows, user), total, q);
  }

  async get(id: bigint, ability: AppAbility, user: AuthUser) {
    const row = await this.prisma.client.approvalRequest.findFirst({
      where: {
        AND: [
          { id },
          accessibleWhere(
            ability,
            'read',
            'ApprovalRequest',
          ) as Prisma.ApprovalRequestWhereInput,
        ],
      },
      include: this.include,
    });
    if (!row) return notFound('Permintaan persetujuan');
    const [item] = await this.decorate([row], user);
    const records = await this.prisma.client.approvalRecord.findMany({
      where: { approvalRequestId: id, deletedAt: null },
      orderBy: { id: 'asc' },
      include: { actor: { select: { id: true, name: true } } },
    });
    return {
      ...item,
      records: records.map(({ actor, ...r }) => ({
        ...r,
        actorName: actor.name,
      })),
    };
  }
}
