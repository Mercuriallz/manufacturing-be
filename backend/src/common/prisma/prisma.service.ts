/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access --
   extension query bersifat generik lintas model; argumen Prisma di sini sengaja dinamis. */
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../../generated/prisma/client';
import { Env } from '../../config/env';
import { requestContext } from '../context/request-context';
import { ClockService } from '../time/clock.service';

/** Model append-only: tanpa deleted_at / updated_*, tidak pernah di-UPDATE/DELETE (BR-17, BR-18). */
const APPEND_ONLY = new Set<string>([
  'ActivityLog',
  'InventoryTransaction',
  'OutboxEvent',
]);

const READ_OPS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'findUnique',
  'findUniqueOrThrow',
  'count',
  'aggregate',
  'groupBy',
]);

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
type Args = Record<string, any>;

function withActor<T extends Args | undefined>(
  data: T,
  key: 'createdBy' | 'updatedBy',
  userId?: bigint,
): T {
  if (userId === undefined || !data) return data;
  return { ...data, [key]: data[key] ?? userId };
}

function buildClient(base: PrismaClient, clock: ClockService) {
  return base.$extends({
    name: 'soft-delete-and-audit-columns',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const a = (args ?? {}) as Args;
          const userId = requestContext.get()?.userId;
          const delegate = (
            base as unknown as Record<
              string,
              Record<string, (x: Args) => Promise<unknown>>
            >
          )[lowerFirst(model)];

          if (APPEND_ONLY.has(model)) {
            if (operation === 'create')
              a.data = withActor(a.data, 'createdBy', userId);
            if (operation === 'createMany') {
              a.data = Array.isArray(a.data)
                ? a.data.map((d: Args) => withActor(d, 'createdBy', userId))
                : withActor(a.data, 'createdBy', userId);
            }
            if (
              [
                'update',
                'updateMany',
                'upsert',
                'delete',
                'deleteMany',
              ].includes(operation)
            ) {
              throw new Error(
                `${model} bersifat append-only: operasi ${operation} tidak diizinkan.`,
              );
            }
            return query(a);
          }

          // Baca: sembunyikan baris soft-deleted kecuali pemanggil menyebut deletedAt secara eksplisit.
          if (READ_OPS.has(operation)) {
            if (a.where?.deletedAt === undefined)
              a.where = { ...a.where, deletedAt: null };
            return query(a);
          }

          switch (operation) {
            case 'create':
              a.data = withActor(a.data, 'createdBy', userId);
              break;
            case 'createMany':
            case 'createManyAndReturn':
              a.data = Array.isArray(a.data)
                ? a.data.map((d: Args) => withActor(d, 'createdBy', userId))
                : withActor(a.data, 'createdBy', userId);
              break;
            case 'update':
            case 'updateMany':
            case 'updateManyAndReturn':
              if (a.where?.deletedAt === undefined)
                a.where = { ...a.where, deletedAt: null };
              a.data = withActor(a.data, 'updatedBy', userId);
              break;
            case 'upsert':
              a.create = withActor(a.create, 'createdBy', userId);
              a.update = withActor(a.update, 'updatedBy', userId);
              break;
            case 'delete': // soft delete
              return delegate.update({
                where: a.where,
                data: withActor(
                  { deletedAt: clock.now() },
                  'updatedBy',
                  userId,
                ),
              });
            case 'deleteMany':
              return delegate.updateMany({
                where: { ...a.where, deletedAt: null },
                data: withActor(
                  { deletedAt: clock.now() },
                  'updatedBy',
                  userId,
                ),
              });
          }
          return query(a);
        },
      },
    },
  });
}

/** Klien ber-extension, dan tipe transaksi interaktifnya (`prisma.client.$transaction(async (tx) => …)`). */
export type DbClient = ReturnType<typeof buildClient>;
export type DbTx = Omit<
  DbClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'
>;

/**
 * - `client`: dipakai semua kode aplikasi. Soft delete otomatis (`deleted_at IS NULL` pada baca, delete → set `deleted_at`),
 *   dan `created_by`/`updated_by` diisi dari user sesi. Filter soft delete tidak menjangkau relasi di `include`/`select` bersarang.
 * - `raw`: tanpa extension, untuk hard delete lewat alur approval Direktur (BR-21), migrasi data, dan tes.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly raw: PrismaClient;
  readonly client: ReturnType<typeof buildClient>;

  constructor(config: ConfigService<Env, true>, clock: ClockService) {
    this.raw = new PrismaClient({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
      }),
    });
    this.client = buildClient(this.raw, clock);
  }

  async onModuleDestroy() {
    await this.raw.$disconnect();
  }
}

export { Prisma };
