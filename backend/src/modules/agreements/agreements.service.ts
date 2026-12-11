import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/auth/auth.types';
import { ApprovalsService } from '../approvals/approvals.service';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import {
  CreateAgreementDto,
  CreateAmendmentDto,
  CreateClauseDto,
  ListAgreementsDto,
  UpdateAgreementDto,
} from './agreements.dto';
import type { AgreementCtx, SignStatus } from './agreements.state';

const d = (s?: string) => (s ? new Date(`${s}T00:00:00Z`) : undefined);

@Injectable()
export class AgreementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly approvals: ApprovalsService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Agreement',
    ) as Prisma.AgreementWhereInput;
  }

  private documentCount(tx: DbTx, id: bigint) {
    return tx.documentLink.count({
      where: {
        entityType: 'agreements',
        entityId: id,
        deletedAt: null,
        document: { deletedAt: null },
      },
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.agreement.findFirst({ where: { id } });
    if (!row) return notFound('Perjanjian');
    const ctx: AgreementCtx = {
      agreementId: id,
      signedDate: row.signedDate,
      startDate: row.startDate,
      documentCount: await this.documentCount(tx, id),
    };
    return {
      status: row.signStatus as SignStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /**
   * Tulis status baru. Transisi yang menyangkut persetujuan memanggil Approval di transaksi yang sama (BR-16):
   * `submit_review` membuka request; `approve` / `request_revision` mencatat keputusan Direktur.
   */
  async persistTransition(
    id: bigint,
    to: SignStatus,
    tx: DbTx,
    input: { action: string; note?: string; user: AuthUser },
  ) {
    const key = { entityType: 'agreements', entityId: id };
    if (input.action === 'submit_review')
      await this.approvals.submit(tx, {
        transactionType: 'agreement',
        ...key,
        proposerId: input.user.id,
      });
    else if (
      input.action === 'approve' ||
      input.action === 'request_revision'
    ) {
      const { outcome } = await this.approvals.decide(tx, {
        ...key,
        decision: input.action === 'approve' ? 'setuju' : 'revisi',
        notes: input.note,
        user: input.user,
      });
      if (outcome === 'pending')
        throw new BusinessRuleError(
          'APPROVAL_STEP_PENDING',
          'Persetujuan belum final.',
          [
            {
              code: 'APPROVAL_STEP_PENDING',
              message:
                'Alur persetujuan perjanjian punya lebih dari satu langkah; hanya alur satu langkah yang didukung transisi ini.',
              ref: { type: 'agreements', id: String(id) },
            },
          ],
        );
    }
    return tx.agreement.update({ where: { id }, data: { signStatus: to } });
  }

  async create(dto: CreateAgreementDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: {
          AND: [
            { id: BigInt(dto.projectId) },
            accessibleWhere(
              ability,
              'read',
              'Project',
            ) as Prisma.ProjectWhereInput,
          ],
        },
        select: { id: true },
      });
      if (!project) return notFound('Proyek');
      const { projectId, startDate, endDate, signedDate, ...rest } = dto;
      const agreement = await tx.agreement.create({
        data: {
          ...rest,
          projectId: BigInt(projectId),
          startDate: d(startDate),
          endDate: d(endDate),
          signedDate: d(signedDate),
        },
      });
      await this.activity.record(
        {
          entityType: 'agreements',
          entityId: agreement.id,
          action: 'agreement.created',
          after: agreement,
        },
        tx,
      );
      return agreement;
    });
  }

  async list(q: ListAgreementsDto, ability: AppAbility) {
    const filters: Prisma.AgreementWhereInput[] = [this.where(ability, 'read')];
    if (q.projectId) filters.push({ projectId: BigInt(q.projectId) });
    if (q.clientId) filters.push({ project: { clientId: BigInt(q.clientId) } });
    if (q.signStatus) filters.push({ signStatus: q.signStatus });
    if (q.expiringWithinDays) {
      const today = this.clock.today();
      const until = new Date(
        today.getTime() + q.expiringWithinDays * 86_400_000,
      );
      filters.push({ endDate: { gte: today, lte: until } });
    }
    if (q.q)
      filters.push({ agreementNo: { contains: q.q, mode: 'insensitive' } });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.agreement.findMany({
        where,
        include: {
          project: { select: { id: true, name: true, clientId: true } },
        },
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.agreement.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.agreement.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include: {
        agreementClausesByAgreement: {
          where: { deletedAt: null },
          orderBy: { id: 'asc' },
        },
        agreementAmendmentsByAgreement: {
          where: { deletedAt: null },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) return notFound('Perjanjian');
    return {
      ...row,
      documentCount: await this.documentCount(this.prisma.client, id),
    };
  }

  private async findWritable(id: bigint, ability: AppAbility, tx: DbTx) {
    const row = await tx.agreement.findFirst({
      where: {
        AND: [
          { id },
          this.where(ability, 'read'),
          this.where(ability, 'update'),
        ],
      },
    });
    return row ?? notFound('Perjanjian');
  }

  /** Perjanjian yang sudah ditandatangani tidak diubah langsung; perubahan lewat addendum. */
  private assertEditable(status: string) {
    if (status === 'ditandatangani')
      throw new BusinessRuleError(
        'AGREEMENT_SIGNED',
        'Perjanjian yang sudah ditandatangani tidak dapat diubah langsung. Gunakan addendum.',
        [
          {
            code: 'AGREEMENT_SIGNED',
            message:
              'Gunakan addendum untuk mengubah perjanjian yang sudah ditandatangani.',
          },
        ],
      );
  }

  async update(id: bigint, dto: UpdateAgreementDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.findWritable(id, ability, tx);
      this.assertEditable(before.signStatus);
      const { startDate, endDate, signedDate, ...rest } = dto;
      const next = {
        start: startDate ? d(startDate)! : before.startDate,
        end: endDate ? d(endDate)! : before.endDate,
      };
      if (next.start && next.end && next.end < next.start)
        throw new BusinessRuleError(
          'INVALID_DATE_RANGE',
          'Tanggal berakhir tidak boleh sebelum tanggal mulai.',
        );
      const after = await tx.agreement.update({
        where: { id },
        data: {
          ...rest,
          startDate: d(startDate),
          endDate: d(endDate),
          signedDate: d(signedDate),
        },
      });
      await this.activity.record(
        {
          entityType: 'agreements',
          entityId: id,
          action: 'agreement.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async addClause(id: bigint, dto: CreateClauseDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const ag = await this.findWritable(id, ability, tx);
      this.assertEditable(ag.signStatus);
      const clause = await tx.agreementClause.create({
        data: {
          agreementId: id,
          articleRef: dto.articleRef,
          obligationType: dto.obligationType,
          deadlineRuleId: dto.deadlineRuleId
            ? BigInt(dto.deadlineRuleId)
            : undefined,
          daysOverride: dto.daysOverride,
          unitOverride: dto.unitOverride,
          clauseText: dto.clauseText,
        },
      });
      await this.activity.record(
        {
          entityType: 'agreements',
          entityId: id,
          action: 'agreement.clause_added',
          after: clause,
        },
        tx,
      );
      return clause;
    });
  }

  /** Addendum hanya untuk perjanjian yang sudah ditandatangani; nomor berurutan, riwayat tidak pernah dihapus. */
  async addAmendment(id: bigint, dto: CreateAmendmentDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const ag = await this.findWritable(id, ability, tx);
      if (ag.signStatus !== 'ditandatangani')
        throw new BusinessRuleError(
          'AGREEMENT_NOT_SIGNED',
          'Addendum hanya untuk perjanjian yang sudah ditandatangani.',
          [
            {
              code: 'AGREEMENT_NOT_SIGNED',
              message:
                'Selesaikan penandatanganan perjanjian sebelum membuat addendum.',
            },
          ],
        );
      if (dto.documentId) {
        const linked = await tx.documentLink.count({
          where: {
            documentId: BigInt(dto.documentId),
            entityType: 'agreements',
            entityId: id,
            deletedAt: null,
            document: { deletedAt: null },
          },
        });
        if (!linked)
          throw new BusinessRuleError(
            'AMENDMENT_DOCUMENT_INVALID',
            'Dokumen addendum tidak valid.',
            [
              {
                code: 'AMENDMENT_DOCUMENT_INVALID',
                message: 'Dokumen harus aktif dan tertaut ke perjanjian ini.',
              },
            ],
          );
      }
      const count = await tx.agreementAmendment.count({
        where: { agreementId: id },
      });
      const amendment = await tx.agreementAmendment.create({
        data: {
          agreementId: id,
          amendmentNo: `ADD-${count + 1}`,
          effectiveDate: d(dto.effectiveDate),
          summary: dto.summary,
        },
      });
      await this.activity.record(
        {
          entityType: 'agreements',
          entityId: id,
          action: 'agreement.amended',
          after: { ...amendment, documentId: dto.documentId },
        },
        tx,
      );
      return amendment;
    });
  }
}
