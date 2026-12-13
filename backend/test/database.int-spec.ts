import { ConfigService } from '@nestjs/config';
import { requestContext } from '../src/common/context/request-context';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ClockService } from '../src/common/time/clock.service';
import { HolidayCalendarService } from '../src/common/time/holiday-calendar.service';
import { SettingsService } from '../src/common/settings/settings.service';
import { toIsoDate } from '../src/common/time/working-day-calculator';

const uniq = (p: string) =>
  `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

describe('Database: extension Prisma & constraint (integrasi)', () => {
  const prisma = new PrismaService(
    { get: () => process.env.DATABASE_URL } as unknown as ConfigService<
      never,
      true
    >,
    new ClockService(),
  );
  afterAll(() => prisma.onModuleDestroy());

  const mkClient = (extra = {}) =>
    prisma.client.client.create({
      data: {
        clientCode: uniq('C'),
        legalName: 'PT Uji',
        entityType: 'badan_usaha',
        ...extra,
      },
    });

  describe('soft delete', () => {
    it('delete → baris tetap ada (deleted_at terisi) tapi hilang dari semua query baca', async () => {
      const c = await mkClient();
      await prisma.client.client.delete({ where: { id: c.id } });
      expect(
        await prisma.client.client.findUnique({ where: { id: c.id } }),
      ).toBeNull();
      expect(
        await prisma.client.client.findMany({ where: { id: c.id } }),
      ).toHaveLength(0);
      expect(await prisma.client.client.count({ where: { id: c.id } })).toBe(0);
      const raw = await prisma.raw.client.findUniqueOrThrow({
        where: { id: c.id },
      });
      expect(raw.deletedAt).not.toBeNull();
    });

    it('deleteMany juga soft delete; update pada baris terhapus tidak mengenai apa pun', async () => {
      const a = await mkClient({ brandName: 'grp' });
      const b = await mkClient({ brandName: 'grp' });
      const r = await prisma.client.client.deleteMany({
        where: { brandName: 'grp' },
      });
      expect(r.count).toBe(2);
      expect(
        (await prisma.raw.client.findUniqueOrThrow({ where: { id: a.id } }))
          .deletedAt,
      ).not.toBeNull();
      const upd = await prisma.client.client.updateMany({
        where: { id: b.id },
        data: { legalName: 'diubah' },
      });
      expect(upd.count).toBe(0);
      expect(
        (await prisma.raw.client.findUniqueOrThrow({ where: { id: b.id } }))
          .legalName,
      ).toBe('PT Uji');
    });

    it('deletedAt eksplisit di where memungkinkan melihat yang terhapus (untuk alur admin)', async () => {
      const c = await mkClient();
      await prisma.client.client.delete({ where: { id: c.id } });
      expect(
        await prisma.client.client.findFirst({
          where: { id: c.id, deletedAt: { not: null } },
        }),
      ).not.toBeNull();
    });
  });

  describe('kolom audit dari konteks request', () => {
    it('created_by dan updated_by diisi dari user sesi; di luar request tetap null', async () => {
      const user = await prisma.raw.user.create({
        data: { email: `${uniq('a')}@t.local`, name: 'A' },
      });
      const outside = await mkClient();
      expect(outside.createdBy).toBeNull();
      const inside = await requestContext.run(
        { userId: user.id },
        async () => await mkClient(),
      );
      expect(inside.createdBy).toBe(user.id);
      const updated = await requestContext.run(
        { userId: user.id },
        async () =>
          await prisma.client.client.update({
            where: { id: outside.id },
            data: { legalName: 'z' },
          }),
      );
      expect(updated.updatedBy).toBe(user.id);
    });
  });

  describe('append-only', () => {
    it('activity_logs & inventory_transactions: update/delete ditolak di level aplikasi', async () => {
      const log = await prisma.client.activityLog.create({
        data: {
          occurredAt: new Date(),
          entityType: 't',
          entityId: 1n,
          action: 'x',
        },
      });
      await expect(
        prisma.client.activityLog.update({
          where: { id: log.id },
          data: { action: 'y' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.client.activityLog.delete({ where: { id: log.id } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.client.inventoryTransaction.deleteMany({}),
      ).rejects.toThrow(/append-only/);
    });
  });

  describe('constraint migrasi SQL mentah (spec §4.2)', () => {
    it('BR-06: PO Parsial tanpa PO Induk ditolak oleh DB; dengan Induk diterima', async () => {
      const c = await mkClient();
      const base = { clientId: c.id, totalValue: '1000.00' };
      await expect(
        prisma.raw.purchaseOrder.create({
          data: { ...base, poNo: uniq('PO'), poType: 'parsial' },
        }),
      ).rejects.toThrow(/po_partial_requires_parent/);
      const induk = await prisma.raw.purchaseOrder.create({
        data: { ...base, poNo: uniq('PO'), poType: 'induk' },
      });
      await expect(
        prisma.raw.purchaseOrder.create({
          data: {
            ...base,
            poNo: uniq('PO'),
            poType: 'parsial',
            parentPoId: induk.id,
          },
        }),
      ).resolves.toBeTruthy();
    });

    it('status di luar daftar ditolak CHECK constraint', async () => {
      await expect(mkClient({ relationshipStatus: 'ngawur' })).rejects.toThrow(
        /ck_clients_relationship_status/,
      );
    });

    it('nomor Batch unik, kecuali yang sudah soft-deleted', async () => {
      const c = await mkClient();
      const product = await prisma.raw.product.create({
        data: { productCode: uniq('P'), clientId: c.id, name: 'P' },
      });
      const po = await prisma.raw.purchaseOrder.create({
        data: { clientId: c.id, totalValue: '1', poNo: uniq('PO') },
      });
      const item = await prisma.raw.purchaseOrderItem.create({
        data: {
          poId: po.id,
          productId: product.id,
          qtyOrdered: '10',
          uom: 'pcs',
        },
      });
      const rec = await prisma.raw.productionRecord.create({
        data: { poItemId: item.id },
      });
      const batchNo = uniq('B');
      const mk = () =>
        prisma.raw.productionBatch.create({
          data: {
            batchNo,
            productionRecordId: rec.id,
            productId: product.id,
            qtyPlanned: '10',
          },
        });
      const first = await mk();
      await expect(mk()).rejects.toThrow(/uq_batch_no|Unique constraint/);
      await prisma.client.productionBatch.delete({ where: { id: first.id } });
      await expect(mk()).resolves.toBeTruthy();
    });

    it('notifikasi unik per (deadline, offset, user): idempotensi scheduler', async () => {
      const rule = await prisma.raw.deadlineRule.findFirstOrThrow({
        where: { code: 'DL-01' },
      });
      const user = await prisma.raw.user.create({
        data: { email: `${uniq('n')}@t.local`, name: 'N' },
      });
      const deadline = await prisma.raw.deadline.create({
        data: {
          ruleId: rule.id,
          entityType: 'products',
          entityId: 1n,
          eventDate: new Date('2026-01-10'),
          dueDate: new Date('2026-07-10'),
        },
      });
      const data = {
        userId: user.id,
        deadlineId: deadline.id,
        offsetDays: -14,
        message: 'H-14',
        channel: 'in_app',
      };
      await prisma.raw.notification.create({ data });
      await expect(prisma.raw.notification.create({ data })).rejects.toThrow(
        /uq_notif_once|Unique constraint/,
      );
      await expect(
        prisma.raw.notification.create({ data: { ...data, offsetDays: -7 } }),
      ).resolves.toBeTruthy();
    });

    it('BPOM selalu per produk: product_id NOT NULL', async () => {
      await expect(
        prisma.raw.$executeRawUnsafe(
          `INSERT INTO bpom_notifications (status, updated_at) VALUES ('persiapan', now())`,
        ),
      ).rejects.toThrow(/product_id|null value/);
    });
  });

  describe('seed (spec §4.4)', () => {
    it('6 role, 12 DL kontraktual, 12 SLA nonaktif tanpa angka, 8 pengingat, 11 alasan, 9 prasyarat', async () => {
      expect(await prisma.client.role.count()).toBe(6);
      expect(
        await prisma.client.deadlineRule.count({
          where: { kind: 'kontraktual' },
        }),
      ).toBe(12);
      const sla = await prisma.client.deadlineRule.findMany({
        where: { kind: 'sla' },
      });
      expect(sla).toHaveLength(12);
      expect(sla.every((r) => !r.isActive && r.amount === null)).toBe(true);
      expect(
        (
          await prisma.client.reminderSchedule.findMany({
            where: { ruleId: null },
            orderBy: { offsetDays: 'asc' },
          })
        ).map((r) => r.offsetDays),
      ).toEqual([-14, -7, -3, -1, 0, 1, 3, 7]);
      expect(await prisma.client.delayReason.count()).toBe(11);
      expect(
        await prisma.client.checklistTemplateItem.count({
          where: { template: { code: 'PRODUKSI_STANDAR' } },
        }),
      ).toBe(9); // 8 prasyarat BRD §12 + kesiapan kemasan
    });

    it('DL-01 = 6 bulan dari tanggal pemberitahuan BPOM; DL-05 = 7 hari kalender', async () => {
      const r = await prisma.client.deadlineRule.findMany({
        where: { code: { in: ['DL-01', 'DL-05'] } },
        orderBy: { code: 'asc' },
      });
      expect(r.map((x) => [x.amount, x.unit, x.baseEvent])).toEqual([
        [6, 'bulan', 'bpom_notice_date'],
        [7, 'hari_kalender', 'handover_received_date'],
      ]);
    });
  });

  describe('HolidayCalendarService', () => {
    it('membaca libur dari DB (seed) + konfigurasi, dan menghitung Hari Kerja', async () => {
      const calendar = new HolidayCalendarService(
        prisma,
        new SettingsService(prisma),
      );
      const calc = await calendar.calculator();
      expect(calc.isWorkingDay(new Date('2026-08-17T00:00:00Z'))).toBe(false); // HUT RI, seed
      expect(
        toIsoDate(calc.addWorkingDays(new Date('2026-08-14T00:00:00Z'), 1)),
      ).toBe('2026-08-18');
    });

    it('libur baru yang ditambahkan terbaca setelah invalidate()', async () => {
      const calendar = new HolidayCalendarService(
        prisma,
        new SettingsService(prisma),
      );
      const day = new Date('2026-09-09T00:00:00Z'); // Rabu
      expect((await calendar.calculator()).isWorkingDay(day)).toBe(true);
      await prisma.raw.holiday.create({
        data: {
          holidayDate: day,
          name: 'Cuti bersama uji',
          type: 'cuti_bersama',
        },
      });
      calendar.invalidate();
      expect((await calendar.calculator()).isWorkingDay(day)).toBe(false);
    });
  });
});
