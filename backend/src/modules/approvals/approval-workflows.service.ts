import { ForbiddenException, Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { OPEN_APPROVAL_STATUSES } from './approvals.service';
import type {
  CreateApprovalWorkflowDto,
  UpdateApprovalWorkflowDto,
} from './approval-workflows.dto';

const rule = (code: string, message: string) =>
  new BusinessRuleError(code, message, [{ code, message }]);

type Input = UpdateApprovalWorkflowDto & { transactionType?: string };

/**
 * Matriks approval sebagai konfigurasi (aturan emas #8, BR-16). Hanya Direktur yang mengubahnya. Alur yang sedang
 * dipakai permintaan berjalan tidak boleh diubah langkahnya (permintaan itu terikat pada alur tersebut).
 */
@Injectable()
export class ApprovalWorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
  ) {}

  private assertDirector(user: AuthUser) {
    if (!user.roles.includes('DIR'))
      throw new ForbiddenException(
        'Hanya Direktur yang dapat mengubah matriks approval.',
      );
  }

  private shape(w: {
    id: bigint;
    transactionType: string;
    minValue: Prisma.Decimal | null;
    maxValue: Prisma.Decimal | null;
    mode: string;
    isActive: boolean;
    approvalWorkflowStepsByWorkflow: {
      id: bigint;
      stepNo: number;
      stepKind: string;
      roleId: bigint;
      role: { code: string; name: string };
    }[];
    _count?: { approvalRequestsByWorkflow: number };
  }) {
    return {
      id: w.id,
      transactionType: w.transactionType,
      minValue: w.minValue?.toFixed(2) ?? null,
      maxValue: w.maxValue?.toFixed(2) ?? null,
      mode: w.mode,
      isActive: w.isActive,
      steps: w.approvalWorkflowStepsByWorkflow.map((s) => ({
        id: s.id,
        stepNo: s.stepNo,
        stepKind: s.stepKind,
        roleId: s.roleId,
        roleCode: s.role.code,
        roleName: s.role.name,
      })),
      requestCount: w._count?.approvalRequestsByWorkflow ?? 0,
    };
  }

  private readonly include = {
    approvalWorkflowStepsByWorkflow: {
      where: { deletedAt: null },
      orderBy: { stepNo: 'asc' as const },
      include: { role: { select: { code: true, name: true } } },
    },
    _count: {
      select: {
        approvalRequestsByWorkflow: {
          where: { status: { in: OPEN_APPROVAL_STATUSES }, deletedAt: null },
        },
      },
    },
  };

  async list() {
    const rows = await this.prisma.client.approvalWorkflow.findMany({
      include: this.include,
      orderBy: [{ transactionType: 'asc' }, { id: 'asc' }],
    });
    const roles = await this.prisma.client.role.findMany({
      select: { id: true, code: true, name: true },
      orderBy: { id: 'asc' },
    });
    return { data: rows.map((w) => this.shape(w)), roles };
  }

  private async validate(tx: DbTx, dto: Input, type: string, selfId?: bigint) {
    const min = dto.minValue ? new Prisma.Decimal(dto.minValue) : null;
    const max = dto.maxValue ? new Prisma.Decimal(dto.maxValue) : null;
    if (min && max && max.lt(min))
      throw rule(
        'WORKFLOW_RANGE_INVALID',
        'Nilai maksimum tidak boleh lebih kecil dari nilai minimum.',
      );
    if (!dto.steps.some((s) => s.stepKind === 'setujui'))
      throw rule(
        'WORKFLOW_NEEDS_APPROVER',
        'Alur harus punya minimal satu langkah "setujui".',
      );
    const roleIds = [...new Set(dto.steps.map((s) => BigInt(s.roleId)))];
    const roles = await tx.role.count({ where: { id: { in: roleIds } } });
    if (roles !== roleIds.length)
      throw rule(
        'WORKFLOW_ROLE_INVALID',
        'Ada peran pada langkah yang tidak ditemukan.',
      );
    if (dto.isActive) {
      const others = await tx.approvalWorkflow.findMany({
        where: {
          transactionType: type,
          isActive: true,
          deletedAt: null,
          ...(selfId ? { id: { not: selfId } } : {}),
        },
      });
      const clash = others.find(
        (o) =>
          (!min || !o.maxValue || o.maxValue.gte(min)) &&
          (!max || !o.minValue || o.minValue.lte(max)),
      );
      if (clash)
        throw rule(
          'WORKFLOW_RANGE_OVERLAP',
          `Rentang nilai bertumpuk dengan alur aktif lain untuk "${type}". Sesuaikan rentang atau nonaktifkan alur yang lain.`,
        );
    }
    return { min, max };
  }

  async create(dto: CreateApprovalWorkflowDto, user: AuthUser) {
    this.assertDirector(user);
    return this.prisma.client.$transaction(async (tx) => {
      const { min, max } = await this.validate(tx, dto, dto.transactionType);
      const row = await tx.approvalWorkflow.create({
        data: {
          transactionType: dto.transactionType,
          minValue: min,
          maxValue: max,
          mode: dto.mode,
          isActive: dto.isActive,
          approvalWorkflowStepsByWorkflow: {
            create: dto.steps.map((s, i) => ({
              stepNo: i + 1,
              stepKind: s.stepKind,
              roleId: BigInt(s.roleId),
            })),
          },
        },
        include: this.include,
      });
      await this.activity.record(
        {
          entityType: 'approval_workflows',
          entityId: row.id,
          action: 'approval_workflow.created',
          after: this.shape(row),
        },
        tx,
      );
      return this.shape(row);
    });
  }

  async update(id: bigint, dto: UpdateApprovalWorkflowDto, user: AuthUser) {
    this.assertDirector(user);
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.approvalWorkflow.findFirst({
        where: { id },
        include: this.include,
      });
      if (!before) return notFound('Alur persetujuan');
      const { min, max } = await this.validate(
        tx,
        dto,
        before.transactionType,
        id,
      );
      const sameSteps =
        before.approvalWorkflowStepsByWorkflow.length === dto.steps.length &&
        before.approvalWorkflowStepsByWorkflow.every(
          (s, i) =>
            s.stepKind === dto.steps[i].stepKind &&
            s.roleId === BigInt(dto.steps[i].roleId),
        );
      if (!sameSteps && before._count.approvalRequestsByWorkflow > 0)
        throw rule(
          'WORKFLOW_IN_USE',
          `Langkah tidak bisa diubah: ada ${before._count.approvalRequestsByWorkflow} permintaan yang sedang berjalan memakai alur ini. Selesaikan dulu, atau buat alur baru dan nonaktifkan yang ini.`,
        );
      if (!sameSteps) {
        await tx.approvalWorkflowStep.updateMany({
          where: { workflowId: id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
        await tx.approvalWorkflowStep.createMany({
          data: dto.steps.map((s, i) => ({
            workflowId: id,
            stepNo: i + 1,
            stepKind: s.stepKind,
            roleId: BigInt(s.roleId),
          })),
        });
      }
      await tx.approvalWorkflow.update({
        where: { id },
        data: {
          minValue: min,
          maxValue: max,
          mode: dto.mode,
          isActive: dto.isActive,
        },
      });
      const after = await tx.approvalWorkflow.findFirstOrThrow({
        where: { id },
        include: this.include,
      });
      await this.activity.record(
        {
          entityType: 'approval_workflows',
          entityId: id,
          action: 'approval_workflow.updated',
          before: this.shape(before),
          after: this.shape(after),
        },
        tx,
      );
      return this.shape(after);
    });
  }
}
