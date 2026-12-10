import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { IntakeStatus, ProjectCtx } from './projects.state';
import {
  AddProjectProductDto,
  CreateProjectDto,
  ListProjectsDto,
  UpdateProjectDto,
} from './projects.dto';

/** Tiga PIC proyek dan peran yang wajib dimiliki masing-masing (FR-PJ-01). */
const PIC_ROLES = {
  picCsId: 'CS',
  picLegalId: 'LEGAL',
  picOpsId: 'OPS',
} as const;
type PicField = keyof typeof PIC_ROLES;

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly settings: SettingsService,
    private readonly clock: ClockService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Project',
    ) as Prisma.ProjectWhereInput;
  }

  /** Setiap PIC harus pengguna aktif dengan peran yang sesuai (CS / Legal / Ops). */
  private async assertPics(
    tx: DbTx,
    pics: Partial<Record<PicField, string | undefined>>,
  ) {
    for (const field of Object.keys(PIC_ROLES) as PicField[]) {
      const raw = pics[field];
      if (!raw) continue;
      const code = PIC_ROLES[field];
      const ok = await tx.user.findFirst({
        where: {
          id: BigInt(raw),
          isActive: true,
          userRolesByUser: { some: { deletedAt: null, role: { code } } },
        },
        select: { id: true },
      });
      if (!ok)
        throw new BusinessRuleError('INVALID_PIC', 'PIC proyek tidak valid.', [
          {
            code: 'INVALID_PIC',
            message: `${field} harus pengguna aktif dengan peran ${code}.`,
            ref: { type: 'users', id: raw },
          },
        ]);
    }
  }

  /** Produk yang ditautkan harus milik klien proyek yang sama. */
  private async assertProducts(tx: DbTx, clientId: bigint, ids: string[]) {
    if (!ids.length) return;
    const unique = [...new Set(ids)].map(BigInt);
    const found = await tx.product.count({
      where: { id: { in: unique }, clientId },
    });
    if (found !== unique.length)
      throw new BusinessRuleError(
        'PRODUCT_CLIENT_MISMATCH',
        'Produk harus milik klien proyek ini.',
        [
          {
            code: 'PRODUCT_CLIENT_MISMATCH',
            message:
              'Satu atau lebih produk tidak ada atau bukan milik klien proyek ini.',
          },
        ],
      );
  }

  async create(dto: CreateProjectDto, ability: AppAbility) {
    const clientId = BigInt(dto.clientId);
    return this.prisma.client.$transaction(async (tx) => {
      const client = await tx.client.findFirst({
        where: {
          AND: [
            { id: clientId },
            accessibleWhere(
              ability,
              'read',
              'Client',
            ) as Prisma.ClientWhereInput,
          ],
        },
      });
      if (!client) return notFound('Klien');
      await this.assertPics(tx, dto);
      await this.assertProducts(tx, clientId, dto.productIds);
      const tmp = await tx.project.create({
        data: {
          projectCode: `TMP-${randomUUID()}`,
          clientId,
          name: dto.name,
          startDate: dto.startDate
            ? new Date(`${dto.startDate}T00:00:00Z`)
            : undefined,
          picCsId: dto.picCsId ? BigInt(dto.picCsId) : undefined,
          picLegalId: dto.picLegalId ? BigInt(dto.picLegalId) : undefined,
          picOpsId: dto.picOpsId ? BigInt(dto.picOpsId) : undefined,
          notes: dto.notes,
          projectProductsByProject: {
            create: [...new Set(dto.productIds)].map((p) => ({
              productId: BigInt(p),
            })),
          },
        },
      });
      const project = await tx.project.update({
        where: { id: tmp.id },
        data: { projectCode: `PRJ-${String(tmp.id).padStart(5, '0')}` },
        include: { projectProductsByProject: true },
      });
      await this.activity.record(
        {
          entityType: 'projects',
          entityId: project.id,
          action: 'project.created',
          after: { ...dto, projectCode: project.projectCode },
        },
        tx,
      );
      return project;
    });
  }

  async list(q: ListProjectsDto, ability: AppAbility) {
    const filters: Prisma.ProjectWhereInput[] = [this.where(ability, 'read')];
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.intakeStatus) filters.push({ intakeStatus: q.intakeStatus });
    if (q.q)
      filters.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { projectCode: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.project.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.project.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.project.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
      include: {
        projectProductsByProject: {
          where: { deletedAt: null },
          include: { product: true },
        },
      },
    });
    return row ?? notFound('Proyek');
  }

  private async findWritable(id: bigint, ability: AppAbility, tx: DbTx) {
    const row = await tx.project.findFirst({
      where: {
        AND: [
          { id },
          this.where(ability, 'read'),
          this.where(ability, 'update'),
        ],
      },
    });
    return row ?? notFound('Proyek');
  }

  async update(id: bigint, dto: UpdateProjectDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.findWritable(id, ability, tx);
      await this.assertPics(tx, dto);
      const { startDate, picCsId, picLegalId, picOpsId, ...rest } = dto;
      const after = await tx.project.update({
        where: { id },
        data: {
          ...rest,
          ...(startDate && { startDate: new Date(`${startDate}T00:00:00Z`) }),
          ...(picCsId && { picCsId: BigInt(picCsId) }),
          ...(picLegalId && { picLegalId: BigInt(picLegalId) }),
          ...(picOpsId && { picOpsId: BigInt(picOpsId) }),
        },
      });
      await this.activity.record(
        {
          entityType: 'projects',
          entityId: id,
          action: 'project.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async addProduct(id: bigint, dto: AddProjectProductDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const project = await this.findWritable(id, ability, tx);
      await this.assertProducts(tx, project.clientId, [dto.productId]);
      const productId = BigInt(dto.productId);
      const existing = await tx.projectProduct.findFirst({
        where: { projectId: id, productId },
      });
      if (existing && !existing.deletedAt) return existing;
      const link = existing
        ? await tx.projectProduct.update({
            where: {
              projectId_productId: { projectId: id, productId },
            },
            data: { deletedAt: null },
          })
        : await tx.projectProduct.create({
            data: { projectId: id, productId },
          });
      await this.activity.record(
        {
          entityType: 'projects',
          entityId: id,
          action: 'project.product_added',
          after: { productId: dto.productId },
        },
        tx,
      );
      return link;
    });
  }

  async loadForTransition(id: bigint, tx: DbTx) {
    const row = await tx.project.findFirst({ where: { id } });
    if (!row) return notFound('Proyek');
    const ctx: ProjectCtx = {
      projectId: id,
      pics: {
        picCsId: row.picCsId,
        picLegalId: row.picLegalId,
        picOpsId: row.picOpsId,
      },
    };
    return {
      status: row.intakeStatus as IntakeStatus,
      ctx,
      record: row as unknown as Record<string, unknown>,
    };
  }

  /**
   * "Siap Dilanjutkan" membuat daftar task lanjutan (FR-CL-02). Daftarnya konfigurasi
   * (`system_settings.project.intake_followup_tasks`), bukan konstanta; PIC tiap task = PIC proyek untuk perannya.
   */
  async createFollowUpTasks(tx: DbTx, projectId: bigint, user: AuthUser) {
    const project = await tx.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    const pics: Record<string, bigint | null> = {
      CS: project.picCsId,
      LEGAL: project.picLegalId,
      OPS: project.picOpsId,
    };
    const templates = await this.settings.get<
      { role: string; title: string; activityCode?: string }[]
    >('project.intake_followup_tasks', []);
    for (const t of templates) {
      const pic = pics[t.role];
      if (!pic) continue; // dijaga readyGuard; template dengan peran lain dilewati
      const task = await tx.task.create({
        data: {
          entityType: 'projects',
          entityId: projectId,
          activityCode: t.activityCode,
          title: t.title,
          picUserId: pic,
          taskAssignmentsByTask: {
            create: {
              assigneeId: pic,
              assignedBy: user.id,
              assignedAt: this.clock.now(),
            },
          },
        },
      });
      await this.activity.record(
        {
          entityType: 'tasks',
          entityId: task.id,
          action: 'task.created',
          after: task,
        },
        tx,
      );
    }
  }
}
