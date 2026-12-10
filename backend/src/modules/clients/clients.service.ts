import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { accessibleWhere } from '../../common/authz/accessible';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  CreateClientDto,
  CreateContactDto,
  ListClientsDto,
  UpdateClientDto,
  UpdateContactDto,
} from './clients.dto';

const LEGAL_FORMS = new Set([
  'pt',
  'cv',
  'ud',
  'pd',
  'tbk',
  'persero',
  'firma',
]);
/** Nama dinormalisasi: huruf kecil, tanpa tanda baca, tanpa bentuk badan usaha (PT/CV/…). */
export const nameTokens = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !LEGAL_FORMS.has(t));
const nibKey = (nib?: string | null) => (nib ?? '').replace(/\D/g, '');

/** Kemiripan nama: token sama persis, salah satu mengandung yang lain, atau irisan token ≥ 60%. */
export function similarNames(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return false;
  const ja = ta.join(' ');
  const jb = tb.join(' ');
  if (ja === jb || ja.includes(jb) || jb.includes(ja)) return true;
  const inter = ta.filter((t) => tb.includes(t)).length;
  return inter / new Set([...ta, ...tb]).size >= 0.6;
}

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
  ) {}

  private readable(ability: AppAbility) {
    return accessibleWhere(
      ability,
      'read',
      'Client',
    ) as Prisma.ClientWhereInput;
  }

  async create(dto: CreateClientDto) {
    return this.prisma.client.$transaction(async (tx) => {
      const { contacts, ...data } = dto;
      const tmp = await tx.client.create({
        data: {
          ...data,
          clientCode: `TMP-${randomUUID()}`,
          clientContactsByClient: { create: this.primaryOnce(contacts) },
        },
      });
      const client = await tx.client.update({
        where: { id: tmp.id },
        data: { clientCode: `CLI-${String(tmp.id).padStart(5, '0')}` },
        include: { clientContactsByClient: true },
      });
      await this.activity.record(
        {
          entityType: 'clients',
          entityId: client.id,
          action: 'client.created',
          after: { ...data, clientCode: client.clientCode },
        },
        tx,
      );
      const warnings = await this.similarClients(tx, client);
      return { ...client, warnings };
    });
  }

  /**
   * FR-CL-01: peringatan (bukan penolakan) bila NIB sama atau nama mirip klien lain. Pencarian memakai seluruh klien
   * tanpa filter akses, karena tujuannya mencegah duplikasi; yang dikembalikan hanya id, kode, dan nama.
   */
  private async similarClients(
    tx: DbTx,
    c: {
      id: bigint;
      legalName: string;
      brandName: string | null;
      nib: string | null;
    },
  ) {
    const tokens = nameTokens(c.legalName);
    const key = nibKey(c.nib);
    const candidates = await tx.client.findMany({
      where: {
        id: { not: c.id },
        OR: [
          ...(key ? [{ nib: { not: null } }] : []),
          ...tokens.map((t) => ({
            legalName: { contains: t, mode: 'insensitive' as const },
          })),
        ],
      },
      select: { id: true, clientCode: true, legalName: true, nib: true },
      take: 500,
    });
    return candidates.flatMap((o) => {
      if (key && nibKey(o.nib) === key)
        return [
          {
            code: 'SIMILAR_CLIENT_NIB',
            message: `NIB sama dengan klien ${o.legalName} (${o.clientCode}).`,
            ref: { type: 'clients', id: String(o.id) },
          },
        ];
      if (similarNames(c.legalName, o.legalName))
        return [
          {
            code: 'SIMILAR_CLIENT_NAME',
            message: `Nama mirip dengan klien ${o.legalName} (${o.clientCode}).`,
            ref: { type: 'clients', id: String(o.id) },
          },
        ];
      return [];
    });
  }

  /** Paling banyak satu kontak utama: bila beberapa ditandai, hanya yang pertama yang dipertahankan. */
  private primaryOnce<T extends { isPrimary: boolean }>(contacts: T[]) {
    let seen = false;
    return contacts.map((c) => {
      const isPrimary = c.isPrimary && !seen;
      seen ||= isPrimary;
      return { ...c, isPrimary };
    });
  }

  async list(q: ListClientsDto, ability: AppAbility) {
    const filters: Prisma.ClientWhereInput[] = [this.readable(ability)];
    if (q.relationshipStatus)
      filters.push({ relationshipStatus: q.relationshipStatus });
    if (q.q)
      filters.push({
        OR: [
          { legalName: { contains: q.q, mode: 'insensitive' } },
          { brandName: { contains: q.q, mode: 'insensitive' } },
          { clientCode: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.client.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.client.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const client = await this.prisma.client.client.findFirst({
      where: { AND: [{ id }, this.readable(ability)] },
      include: {
        clientContactsByClient: {
          where: { deletedAt: null },
          orderBy: { id: 'asc' },
        },
      },
    });
    return client ?? notFound('Klien');
  }

  private async findWritable(id: bigint, ability: AppAbility, tx: DbTx) {
    const row = await tx.client.findFirst({
      where: {
        AND: [
          { id },
          this.readable(ability),
          accessibleWhere(
            ability,
            'update',
            'Client',
          ) as Prisma.ClientWhereInput,
        ],
      },
    });
    return row ?? notFound('Klien');
  }

  async update(id: bigint, dto: UpdateClientDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await this.findWritable(id, ability, tx);
      const after = await tx.client.update({ where: { id }, data: dto });
      await this.activity.record(
        {
          entityType: 'clients',
          entityId: id,
          action: 'client.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  async addContact(id: bigint, dto: CreateContactDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.findWritable(id, ability, tx);
      if (dto.isPrimary)
        await tx.clientContact.updateMany({
          where: { clientId: id, isPrimary: true, deletedAt: null },
          data: { isPrimary: false },
        });
      const contact = await tx.clientContact.create({
        data: { ...dto, clientId: id },
      });
      await this.activity.record(
        {
          entityType: 'clients',
          entityId: id,
          action: 'client.contact_added',
          after: contact,
        },
        tx,
      );
      return contact;
    });
  }

  async updateContact(
    id: bigint,
    contactId: bigint,
    dto: UpdateContactDto,
    ability: AppAbility,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      await this.findWritable(id, ability, tx);
      const before = await tx.clientContact.findFirst({
        where: { id: contactId, clientId: id, deletedAt: null },
      });
      if (!before) return notFound('Kontak');
      if (dto.isPrimary)
        await tx.clientContact.updateMany({
          where: { clientId: id, isPrimary: true, id: { not: contactId } },
          data: { isPrimary: false },
        });
      const after = await tx.clientContact.update({
        where: { id: contactId },
        data: dto,
      });
      await this.activity.record(
        {
          entityType: 'clients',
          entityId: id,
          action: 'client.contact_updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }
}
