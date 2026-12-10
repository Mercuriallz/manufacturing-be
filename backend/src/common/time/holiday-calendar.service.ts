import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { WorkingDayCalculator } from './working-day-calculator';

/** Membangun WorkingDayCalculator dari tabel `holidays` + `system_settings`. Cache di memori; `invalidate()` saat libur diubah. */
@Injectable()
export class HolidayCalendarService {
  private cached?: { calc: WorkingDayCalculator; at: number };
  private static readonly TTL_MS = 5 * 60_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async calculator(): Promise<WorkingDayCalculator> {
    if (
      this.cached &&
      Date.now() - this.cached.at < HolidayCalendarService.TTL_MS
    )
      return this.cached.calc;
    const [rows, workingDays, cutiBersamaIsHoliday] = await Promise.all([
      this.prisma.client.holiday.findMany({
        select: { holidayDate: true, type: true },
      }),
      this.settings.get<number[]>('calendar.working_days', [1, 2, 3, 4, 5]),
      this.settings.get<boolean>('calendar.cuti_bersama_is_holiday', true),
    ]);
    const holidays = rows
      .filter((r) => cutiBersamaIsHoliday || r.type !== 'cuti_bersama')
      .map((r) => r.holidayDate);
    const calc = new WorkingDayCalculator({ holidays, workingDays });
    this.cached = { calc, at: Date.now() };
    return calc;
  }

  invalidate() {
    this.cached = undefined;
  }
}
