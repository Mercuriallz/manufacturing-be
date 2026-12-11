import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettingsService } from '../../common/settings/settings.service';
import { ClockService } from '../../common/time/clock.service';
import { PlanningService } from './planning.service';

const TYPE_LABEL: Record<string, string> = {
  below_min: 'Stok di bawah minimum',
  insufficient_for_plan: 'Bahan tidak cukup untuk rencana produksi',
  expiring_soon: 'Lot mendekati kedaluwarsa',
  expired_with_stock: 'Lot kedaluwarsa masih bersaldo',
  unused_special_packaging: 'Kemasan khusus belum terpakai',
};

/** `entity_type` notifikasi mengikuti tabel; yang tidak punya halaman detail mengarah ke daftarnya. */
const ENTITY_TYPE: Record<string, string> = {
  raw_material: 'raw_materials',
  packaging: 'packaging_items',
};

export interface InventoryAlertRunResult {
  alerts: number;
  notificationsCreated: number;
}

/**
 * Job harian peringatan stok (FR-IN-07): menghitung peringatan lalu memberi tahu Manager Operasional lewat notifikasi
 * in-app. Idempoten: peringatan yang sama (jenis + objek) tidak dikirim ulang ke orang yang sama dalam
 * `inventory.alert_renotify_days` hari; peringatan yang masih berlaku diingatkan lagi setelah jeda itu.
 */
@Injectable()
export class InventoryAlertsService {
  private readonly log = new Logger(InventoryAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly settings: SettingsService,
    private readonly planning: PlanningService,
  ) {}

  async runDaily(): Promise<InventoryAlertRunResult> {
    const c = this.prisma.client;
    const [renotifyDays, { alerts }] = await Promise.all([
      this.settings.get<number>('inventory.alert_renotify_days', 7),
      this.planning.alerts(undefined),
    ]);
    const recipients = await c.userRole.findMany({
      where: { role: { code: 'OPS' }, user: { isActive: true } },
      select: { userId: true },
    });
    const now = this.clock.now();
    const since = new Date(now.getTime() - renotifyDays * 86_400_000);
    let created = 0;
    for (const a of alerts) {
      const entityType = ENTITY_TYPE[a.ref.type] ?? a.ref.type;
      const entityId = BigInt(a.ref.id);
      const prefix = `${TYPE_LABEL[a.type]}: `;
      for (const { userId } of recipients) {
        const recent = await c.notification.count({
          where: {
            userId,
            entityType,
            entityId,
            message: { startsWith: prefix },
            sentAt: { gte: since },
            deletedAt: null,
          },
        });
        if (recent) continue;
        await c.notification.create({
          data: {
            userId,
            entityType,
            entityId,
            channel: 'in_app',
            sentAt: now,
            message: `${prefix}${a.message}`,
          },
        });
        created++;
      }
    }
    this.log.log(
      `Inventory alerts run: ${alerts.length} alerts, ${created} notifications`,
    );
    return { alerts: alerts.length, notificationsCreated: created };
  }
}
