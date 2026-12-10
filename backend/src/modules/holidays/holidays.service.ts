import { ForbiddenException, Injectable } from '@nestjs/common';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AppAbility } from '../../common/authz/ability.factory';
import { canUnrestricted } from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { PrismaService } from '../../common/prisma/prisma.service';
import { HolidayCalendarService } from '../../common/time/holiday-calendar.service';
import {
  CreateHolidayDto,
  ListHolidaysDto,
  UpdateHolidayDto,
} from './holidays.dto';

const day = (s: string) => new Date(`${s}T00:00:00Z`);

/** Kalender libur (FR-CF-01). Mengubahnya memengaruhi hitungan Hari Kerja, jadi cache kalkulator dibuang saat berubah. */
@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly calendar: HolidayCalendarService,
  ) {}

  private assertCanEdit(ability: AppAbility) {
    if (!canUnrestricted(ability, 'update', 'Holiday'))
      throw new ForbiddenException(
        'Hanya Direktur yang dapat mengubah kalender libur.',
      );
  }

  list(q: ListHolidaysDto) {
    return this.prisma.client.holiday.findMany({
      where: q.year
        ? {
            holidayDate: {
              gte: day(`${q.year}-01-01`),
              lte: day(`${q.year}-12-31`),
            },
          }
        : {},
      orderBy: { holidayDate: 'asc' },
    });
  }

  async create(dto: CreateHolidayDto, ability: AppAbility) {
    this.assertCanEdit(ability);
    const date = day(dto.holidayDate);
    const row = await this.prisma.client.$transaction(async (tx) => {
      // tanggal bersifat unik di DB; libur yang pernah dihapus (soft delete) dihidupkan kembali
      const old = await this.prisma.raw.holiday.findUnique({
        where: { holidayDate: date },
      });
      if (old && !old.deletedAt)
        throw new BusinessRuleError(
          'HOLIDAY_EXISTS',
          'Tanggal tersebut sudah terdaftar sebagai hari libur.',
          [
            {
              code: 'HOLIDAY_EXISTS',
              message: `Tanggal ${dto.holidayDate} sudah ada: ${old.name}.`,
            },
          ],
        );
      const created = old
        ? await tx.holiday.update({
            // hidupkan kembali: filter bawaan hanya melihat baris aktif, jadi `deletedAt` disebut eksplisit
            where: { id: old.id, deletedAt: { not: null } },
            data: { name: dto.name, type: dto.type, deletedAt: null },
          })
        : await tx.holiday.create({
            data: { holidayDate: date, name: dto.name, type: dto.type },
          });
      await this.activity.record(
        {
          entityType: 'holidays',
          entityId: created.id,
          action: 'holiday.created',
          after: created,
        },
        tx,
      );
      return created;
    });
    this.calendar.invalidate();
    return row;
  }

  async update(id: bigint, dto: UpdateHolidayDto, ability: AppAbility) {
    this.assertCanEdit(ability);
    const row = await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.holiday.findFirst({ where: { id } });
      if (!before) return notFound('Hari libur');
      const after = await tx.holiday.update({
        where: { id },
        data: {
          ...dto,
          holidayDate: dto.holidayDate ? day(dto.holidayDate) : undefined,
        },
      });
      await this.activity.record(
        {
          entityType: 'holidays',
          entityId: id,
          action: 'holiday.updated',
          before,
          after,
        },
        tx,
      );
      return after;
    });
    this.calendar.invalidate();
    return row;
  }

  async remove(id: bigint, ability: AppAbility) {
    this.assertCanEdit(ability);
    await this.prisma.client.$transaction(async (tx) => {
      const before = await tx.holiday.findFirst({ where: { id } });
      if (!before) return notFound('Hari libur');
      await tx.holiday.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.activity.record(
        {
          entityType: 'holidays',
          entityId: id,
          action: 'holiday.deleted',
          before,
        },
        tx,
      );
    });
    this.calendar.invalidate();
    return { id, deleted: true };
  }
}
