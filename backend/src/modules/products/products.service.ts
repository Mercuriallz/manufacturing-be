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
  CreateProductDto,
  ListProductsDto,
  UpdateProductDto,
} from './products.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
  ) {}

  private where(ability: AppAbility, action: 'read' | 'update') {
    return accessibleWhere(
      ability,
      action,
      'Product',
    ) as Prisma.ProductWhereInput;
  }

  async create(dto: CreateProductDto, ability: AppAbility) {
    const clientId = BigInt(dto.clientId);
    return this.prisma.client.$transaction(async (tx) => {
      // klien harus ada dan terlihat oleh pembuat (tidak membuat produk di klien yang tak boleh diakses)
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
      const { clientId: _omit, ...rest } = dto;
      void _omit;
      const tmp = await tx.product.create({
        data: { ...rest, clientId, productCode: `TMP-${randomUUID()}` },
      });
      const product = await tx.product.update({
        where: { id: tmp.id },
        data: { productCode: `PRD-${String(tmp.id).padStart(5, '0')}` },
      });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: product.id,
          action: 'product.created',
          after: product,
        },
        tx,
      );
      return product;
    });
  }

  async list(q: ListProductsDto, ability: AppAbility) {
    const filters: Prisma.ProductWhereInput[] = [this.where(ability, 'read')];
    if (q.clientId) filters.push({ clientId: BigInt(q.clientId) });
    if (q.sampleStatus) filters.push({ sampleStatus: q.sampleStatus });
    if (q.q)
      filters.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { productCode: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.product.findMany({
        where,
        orderBy: { id: 'desc' },
        ...skipTake(q),
      }),
      this.prisma.client.product.count({ where }),
    ]);
    return paginated(rows, total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const row = await this.prisma.client.product.findFirst({
      where: { AND: [{ id }, this.where(ability, 'read')] },
    });
    return row ?? notFound('Produk');
  }

  async update(id: bigint, dto: UpdateProductDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx: DbTx) => {
      const before = await tx.product.findFirst({
        where: {
          AND: [
            { id },
            this.where(ability, 'read'),
            this.where(ability, 'update'),
          ],
        },
      });
      if (!before) return notFound('Produk');
      const after = await tx.product.update({ where: { id }, data: dto });
      await this.activity.record(
        {
          entityType: 'products',
          entityId: id,
          action: 'product.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }
}
