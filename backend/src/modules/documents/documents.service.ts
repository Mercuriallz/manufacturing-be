import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import { AbilityFactory, AppAbility } from '../../common/authz/ability.factory';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import {
  CreateDocumentDto,
  CreateLinkDto,
  CreateVersionDto,
  ListDocumentsDto,
  UploadUrlDto,
} from './documents.dto';
import { ObjectStorage } from './object-storage';

const UPLOAD_TTL_S = 10 * 60;
const DOWNLOAD_TTL_S = 15 * 60; // spec §12: ≤ 15 menit
/** Hanya DIR dan LEGAL yang boleh melihat dokumen `legal_confidential` (spec §12). */
const CONFIDENTIAL_ROLES = ['DIR', 'LEGAL'];

const safeName = (n: string) =>
  n
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || 'berkas';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly abilities: AbilityFactory,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  /** Langkah 1: URL unggah. Kunci diawali `documents/pending/<userId>/` sehingga langkah 2 hanya menerima berkas milik pengunggah. */
  async createUploadUrl(dto: UploadUrlDto, user: AuthUser) {
    const storagePath = `documents/pending/${user.id}/${randomUUID()}-${safeName(dto.fileName)}`;
    const uploadUrl = await this.storage.presignPut(storagePath, {
      contentType: dto.mimeType,
      size: dto.size,
      expiresInSeconds: UPLOAD_TTL_S,
    });
    return {
      uploadUrl,
      storagePath,
      method: 'PUT',
      headers: { 'Content-Type': dto.mimeType },
      expiresInSeconds: UPLOAD_TTL_S,
    };
  }

  /** Batasi `Document` pada yang boleh dilihat user: level akses + (scope assigned) dokumen miliknya atau tertaut ke entitas tugasnya. */
  private async visibility(
    user: AuthUser,
    ability: AppAbility,
  ): Promise<Prisma.DocumentWhereInput> {
    const and: Prisma.DocumentWhereInput[] = [];
    if (!user.roles.some((r) => CONFIDENTIAL_ROLES.includes(r))) {
      and.push({
        OR: [
          { accessLevel: null },
          { accessLevel: { not: 'legal_confidential' } },
        ],
      });
    }
    const unrestricted = ability
      .rulesFor('read', 'Document')
      .some((r) => !r.conditions);
    if (!unrestricted) {
      const assigned = await this.abilities.assignedEntityIds(user.id);
      const pairs = [...assigned.entries()].map(([entityType, ids]) => ({
        entityType,
        entityId: { in: ids },
      }));
      and.push({
        OR: [
          { createdBy: user.id },
          ...(pairs.length
            ? [
                {
                  documentLinksByDocument: {
                    some: { OR: pairs, deletedAt: null },
                  },
                },
              ]
            : []),
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  private async findVisible(id: bigint, user: AuthUser, ability: AppAbility) {
    const doc = await this.prisma.client.document.findFirst({
      where: { id, ...(await this.visibility(user, ability)) },
    });
    if (!doc) throw new NotFoundException('Dokumen tidak ditemukan.');
    return doc;
  }

  private async assertUploaded(storagePath: string, user: AuthUser) {
    if (!storagePath.startsWith(`documents/pending/${user.id}/`)) {
      throw new BusinessRuleError(
        'INVALID_STORAGE_PATH',
        'Berkas tidak berasal dari unggahan Anda.',
        [
          {
            code: 'INVALID_STORAGE_PATH',
            message:
              'storagePath harus berasal dari /documents/upload-url oleh pengguna yang sama.',
          },
        ],
      );
    }
    const used = await this.prisma.client.documentVersion.count({
      where: { storagePath },
    });
    if (used)
      throw new BusinessRuleError(
        'STORAGE_PATH_USED',
        'Berkas ini sudah dipakai oleh dokumen lain.',
      );
    if (!(await this.storage.exists(storagePath))) {
      throw new BusinessRuleError(
        'UPLOAD_NOT_FOUND',
        'Berkas belum terunggah. Unggah ke URL yang diberikan lebih dulu.',
        [
          {
            code: 'UPLOAD_NOT_FOUND',
            message: 'Berkas tidak ditemukan di penyimpanan.',
          },
        ],
      );
    }
  }

  /** Langkah 2: simpan metadata, versi 1, dan tautan entitas dalam satu transaksi. */
  async create(dto: CreateDocumentDto, user: AuthUser) {
    await this.assertUploaded(dto.storagePath, user);
    return this.prisma.client.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: {
          name: dto.name,
          docType: dto.docType,
          docCategory: dto.docCategory,
          docNumber: dto.docNumber,
          docDate: dto.docDate
            ? new Date(`${dto.docDate}T00:00:00Z`)
            : undefined,
          issuer: dto.issuer,
          accessLevel: dto.accessLevel,
          status: 'aktif',
          currentVersion: 1,
          documentVersionsByDocument: {
            create: {
              versionNo: 1,
              storagePath: dto.storagePath,
              mimeType: dto.mimeType,
              uploadedBy: user.id,
              uploadedAt: this.clock.now(),
              notes: dto.notes,
            },
          },
          documentLinksByDocument: {
            create: dto.links.map((l) => ({
              entityType: l.entityType,
              entityId: BigInt(l.entityId),
            })),
          },
        },
        include: {
          documentVersionsByDocument: true,
          documentLinksByDocument: true,
        },
      });
      await this.activity.record(
        {
          entityType: 'documents',
          entityId: doc.id,
          action: 'document.created',
          after: { name: doc.name, links: dto.links },
        },
        tx,
      );
      return doc;
    });
  }

  async addVersion(
    id: bigint,
    dto: CreateVersionDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.findVisible(id, user, ability);
    await this.assertUploaded(dto.storagePath, user);
    return this.prisma.client.$transaction(async (tx) => {
      // increment atomik → nomor versi unik walau ada unggahan bersamaan
      const doc = await tx.document.update({
        where: { id },
        data: { currentVersion: { increment: 1 }, status: 'aktif' },
      });
      const version = await tx.documentVersion.create({
        data: {
          documentId: id,
          versionNo: doc.currentVersion,
          storagePath: dto.storagePath,
          mimeType: dto.mimeType,
          uploadedBy: user.id,
          uploadedAt: this.clock.now(),
          notes: dto.notes,
        },
      });
      await this.activity.record(
        {
          entityType: 'documents',
          entityId: id,
          action: 'document.version_added',
          after: { versionNo: version.versionNo },
        },
        tx,
      );
      return version;
    });
  }

  async addLink(
    id: bigint,
    dto: CreateLinkDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    await this.findVisible(id, user, ability);
    const link = await this.prisma.client.documentLink.create({
      data: {
        documentId: id,
        entityType: dto.entityType,
        entityId: BigInt(dto.entityId),
      },
    });
    await this.activity.record({
      entityType: 'documents',
      entityId: id,
      action: 'document.linked',
      after: dto,
    });
    return link;
  }

  async list(q: ListDocumentsDto, user: AuthUser, ability: AppAbility) {
    const filters: Prisma.DocumentWhereInput[] = [
      await this.visibility(user, ability),
    ];
    if (q.docCategory) filters.push({ docCategory: q.docCategory });
    if (q.entityType) {
      filters.push({
        documentLinksByDocument: {
          some: {
            entityType: q.entityType,
            deletedAt: null,
            ...(q.entityId ? { entityId: BigInt(q.entityId) } : {}),
          },
        },
      });
    }
    if (q.q) {
      filters.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { docNumber: { contains: q.q, mode: 'insensitive' } },
          { docType: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    }
    const where: Prisma.DocumentWhereInput = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.document.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.document.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, user: AuthUser, ability: AppAbility) {
    await this.findVisible(id, user, ability);
    return this.prisma.client.document.findUniqueOrThrow({
      where: { id },
      include: {
        documentVersionsByDocument: {
          where: { deletedAt: null },
          orderBy: { versionNo: 'desc' },
          select: {
            id: true,
            versionNo: true,
            mimeType: true,
            uploadedBy: true,
            uploadedAt: true,
            notes: true,
          },
        },
        documentLinksByDocument: { where: { deletedAt: null } },
      },
    });
  }

  /** Cek izin lalu beri presigned GET (≤ 15 menit). Setiap unduhan tercatat di activity_logs. */
  async download(
    id: bigint,
    versionNo: number,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const doc = await this.findVisible(id, user, ability);
    const version = await this.prisma.client.documentVersion.findFirst({
      where: { documentId: id, versionNo },
    });
    if (!version) throw new NotFoundException('Versi dokumen tidak ditemukan.');
    const filename = version.storagePath
      .split('/')
      .pop()!
      .replace(/^[0-9a-f-]{36}-/, '');
    const url = await this.storage.presignGet(version.storagePath, {
      filename,
      expiresInSeconds: DOWNLOAD_TTL_S,
    });
    await this.activity.record({
      entityType: 'documents',
      entityId: doc.id,
      action: 'document.downloaded',
      after: { versionNo },
    });
    return url;
  }
}
