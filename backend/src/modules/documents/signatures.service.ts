import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { DocumentsService } from './documents.service';
import {
  MAX_SIGNATURE_BYTES,
  SaveSignatureDto,
  SignDocumentDto,
} from './signatures.dto';
import { stampPdf } from './signature-stamp';
import { ObjectStorage } from './object-storage';

const PDF = 'application/pdf';
const DEFAULT_ROLES = ['DIR', 'LEGAL', 'OPS'];
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const err = (
  code: string,
  message: string,
  ref?: { type: string; id: string },
) => new BusinessRuleError(code, message, [{ code, message, ref }]);
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Decode data URL PNG dan pastikan benar-benar PNG dan tidak melebihi batas. */
function decodePng(dataUrl: string): Buffer {
  const buf = Buffer.from(
    dataUrl.slice('data:image/png;base64,'.length),
    'base64',
  );
  if (buf.length > MAX_SIGNATURE_BYTES || !buf.subarray(0, 8).equals(PNG_MAGIC))
    throw err(
      'INVALID_SIGNATURE_IMAGE',
      'Gambar tanda tangan harus berupa PNG yang sah dan tidak lebih dari 200 KB.',
    );
  return buf;
}

/**
 * Tanda tangan elektronik internal (bukan tanda tangan tersertifikasi): pengguna berperan yang diizinkan (konfigurasi
 * `signature.allowed_roles`) menandatangani versi terbaru sebuah PDF. Hasilnya versi dokumen baru berisi lembar tanda tangan
 * bergambar + QR; nama, peran, waktu, dan hash dicatat. Versi lama tidak diubah. Identitas selalu dari sesi.
 */
@Injectable()
export class SignaturesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly documents: DocumentsService,
    private readonly settings: SettingsService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private async signingRole(user: AuthUser) {
    const allowed = await this.settings.get<string[]>(
      'signature.allowed_roles',
      DEFAULT_ROLES,
    );
    return allowed.find((r) => user.roles.includes(r)) ?? null;
  }

  private verifyUrl(token: string) {
    const base = this.config
      .get('APP_PUBLIC_URL', { infer: true })
      .replace(/\/$/, '');
    return `${base}/verifikasi/${token}`;
  }

  async me(user: AuthUser) {
    const role = await this.signingRole(user);
    const row = await this.prisma.client.userSignature.findFirst({
      where: { userId: user.id, deletedAt: null },
    });
    return { canSign: !!role, imagePng: row?.imagePng ?? null };
  }

  async saveMine(dto: SaveSignatureDto, user: AuthUser) {
    if (!(await this.signingRole(user)))
      throw new ForbiddenException(
        'Peran Anda tidak diizinkan menandatangani dokumen.',
      );
    decodePng(dto.imagePng);
    await this.prisma.client.userSignature.upsert({
      where: { userId: user.id },
      update: { imagePng: dto.imagePng, deletedAt: null },
      create: { userId: user.id, imagePng: dto.imagePng },
    });
    // gambar tidak ikut ke log: hanya fakta bahwa tanda tangan tersimpan diperbarui
    await this.activity.record({
      entityType: 'users',
      entityId: user.id,
      action: 'signature.image_saved',
    });
    return { canSign: true, imagePng: dto.imagePng };
  }

  private present(row: Prisma.DocumentSignatureGetPayload<object>) {
    return {
      id: row.id,
      documentId: row.documentId,
      sourceVersionNo: row.sourceVersionNo,
      signedVersionNo: row.signedVersionNo,
      signerId: row.signerId,
      signerName: row.signerName,
      signerRole: row.signerRole,
      reason: row.reason,
      signedAt: row.signedAt,
      verifyToken: row.verifyToken,
      verifyUrl: this.verifyUrl(row.verifyToken),
    };
  }

  async list(documentId: bigint, user: AuthUser, ability: AppAbility) {
    await this.documents.findVisible(documentId, user, ability);
    const rows = await this.prisma.client.documentSignature.findMany({
      where: { documentId, deletedAt: null },
      orderBy: { id: 'asc' },
    });
    return rows.map((r) => this.present(r));
  }

  async sign(
    documentId: bigint,
    dto: SignDocumentDto,
    user: AuthUser,
    ability: AppAbility,
  ) {
    const role = await this.signingRole(user);
    if (!role)
      throw new ForbiddenException(
        'Peran Anda tidak diizinkan menandatangani dokumen.',
      );
    const doc = await this.documents.findVisible(documentId, user, ability);
    const ref = { type: 'documents', id: String(documentId) };
    const source = await this.prisma.client.documentVersion.findFirst({
      where: { documentId, versionNo: doc.currentVersion, deletedAt: null },
    });
    if (!source) return notFound('Versi dokumen');
    if (source.mimeType !== PDF)
      throw err(
        'SIGN_ONLY_PDF',
        'Hanya dokumen PDF yang dapat ditandatangani di aplikasi.',
        ref,
      );
    const already = await this.prisma.client.documentSignature.count({
      where: {
        documentId,
        signerId: user.id,
        signedVersionNo: doc.currentVersion,
        deletedAt: null,
      },
    });
    if (already)
      throw err(
        'ALREADY_SIGNED',
        'Anda sudah menandatangani versi terbaru dokumen ini.',
        ref,
      );

    const image =
      dto.imagePng ??
      (
        await this.prisma.client.userSignature.findFirst({
          where: { userId: user.id, deletedAt: null },
        })
      )?.imagePng;
    if (!image)
      throw err(
        'SIGNATURE_IMAGE_REQUIRED',
        'Gambar tanda tangan belum ada. Gambar tanda tangan Anda terlebih dulu.',
        ref,
      );

    const sourceBytes = await this.storage.get(source.storagePath);
    const roleRow = await this.prisma.client.role.findFirst({
      where: { code: role },
    });
    const token = randomBytes(24).toString('base64url');
    const signedAt = this.clock.now();
    let stamped: Buffer;
    try {
      stamped = await stampPdf(sourceBytes, {
        signerName: user.name,
        signerRoleLabel: roleRow?.name ?? role,
        signedAt,
        reason: dto.reason ?? null,
        imagePng: decodePng(image),
        verifyUrl: this.verifyUrl(token),
        token,
      });
    } catch (e) {
      if (e instanceof BusinessRuleError) throw e;
      throw err(
        'PDF_UNREADABLE',
        'Berkas PDF tidak dapat diproses (rusak atau terkunci).',
        ref,
      );
    }
    const nextNo = doc.currentVersion + 1;
    const key = `documents/${documentId}/v${nextNo}-${randomUUID()}-ditandatangani.pdf`;
    await this.storage.put(key, stamped, PDF);

    return this.prisma.client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${documentId} FOR UPDATE`;
      const fresh = await tx.document.findFirstOrThrow({
        where: { id: documentId },
      });
      if (fresh.currentVersion !== doc.currentVersion)
        throw err(
          'DOCUMENT_CHANGED',
          'Dokumen berubah saat ditandatangani. Muat ulang lalu coba lagi.',
          ref,
        );
      await tx.document.update({
        where: { id: documentId },
        data: { currentVersion: nextNo, status: 'aktif' },
      });
      await tx.documentVersion.create({
        data: {
          documentId,
          versionNo: nextNo,
          storagePath: key,
          mimeType: PDF,
          uploadedBy: user.id,
          uploadedAt: signedAt,
          notes: `Ditandatangani elektronik oleh ${user.name}`,
        },
      });
      const row = await tx.documentSignature.create({
        data: {
          documentId,
          sourceVersionNo: doc.currentVersion,
          signedVersionNo: nextNo,
          signerId: user.id,
          signerName: user.name,
          signerRole: role,
          reason: dto.reason,
          sourceSha256: sha256(sourceBytes),
          signedSha256: sha256(stamped),
          verifyToken: token,
          signedAt,
        },
      });
      await this.activity.record(
        {
          entityType: 'documents',
          entityId: documentId,
          action: 'document.signed',
          after: {
            versionNo: nextNo,
            signer: user.name,
            role,
            signatureId: row.id,
          },
          note: dto.reason,
        },
        tx,
      );
      return this.present(row);
    });
  }

  /** Verifikasi publik lewat QR: tanpa sesi, hanya menampilkan data minimum; keutuhan dicek dari hash berkas tersimpan. */
  async verify(token: string) {
    const sig = await this.prisma.client.documentSignature.findFirst({
      where: { verifyToken: token, deletedAt: null },
      include: {
        document: {
          select: { name: true, docType: true, currentVersion: true },
        },
      },
    });
    if (!sig) return notFound('Tanda tangan');
    const version = await this.prisma.client.documentVersion.findFirst({
      where: { documentId: sig.documentId, versionNo: sig.signedVersionNo },
    });
    let integrity: 'sesuai' | 'berubah' | 'tidak_dapat_diperiksa' =
      'tidak_dapat_diperiksa';
    if (version) {
      try {
        integrity =
          sha256(await this.storage.get(version.storagePath)) ===
          sig.signedSha256
            ? 'sesuai'
            : 'berubah';
      } catch {
        integrity = 'tidak_dapat_diperiksa';
      }
    }
    const role = await this.prisma.client.role.findFirst({
      where: { code: sig.signerRole },
    });
    return {
      valid: integrity === 'sesuai',
      integrity,
      documentName: sig.document.name,
      documentType: sig.document.docType,
      versionNo: sig.signedVersionNo,
      isLatestVersion: sig.document.currentVersion === sig.signedVersionNo,
      signerName: sig.signerName,
      signerRole: role?.name ?? sig.signerRole,
      signedAt: sig.signedAt,
      sha256: sig.signedSha256,
    };
  }
}
