/**
 * Kalkulasi tanggal kalender untuk Deadline Engine (BE spec §7.3).
 *
 * Semua tanggal adalah Date pada 00:00 UTC (setara kolom @db.Date), dihitung murni dengan metode UTC
 * sehingga hasilnya tidak bergantung zona waktu proses.
 */
export interface CalendarConfig {
  /** Tanggal libur (nasional, cuti bersama, perusahaan) yang dihitung bukan Hari Kerja. */
  holidays: Iterable<Date | string>;
  /** Hari kerja, 1=Senin … 7=Minggu. Default Senin–Jumat. */
  workingDays?: number[];
}

const DAY_MS = 86_400_000;

export function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function utcDate(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d));
}

export class WorkingDayCalculator {
  private readonly holidays: Set<string>;
  private readonly workingDays: Set<number>;

  constructor(config: CalendarConfig) {
    this.holidays = new Set(
      [...config.holidays].map((h) =>
        typeof h === 'string' ? h : toIsoDate(h),
      ),
    );
    this.workingDays = new Set(config.workingDays ?? [1, 2, 3, 4, 5]);
  }

  isWorkingDay(date: Date): boolean {
    const dow = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
    return this.workingDays.has(dow) && !this.holidays.has(toIsoDate(date));
  }

  addCalendarDays(date: Date, n: number): Date {
    return new Date(date.getTime() + n * DAY_MS);
  }

  /**
   * Tambah/kurang `n` Hari Kerja. Hari ke-1 = Hari Kerja pertama SETELAH `date` (atau SEBELUM bila n negatif).
   * `date` sendiri tidak dihitung, walau jatuh di Hari Kerja. n = 0 mengembalikan `date` apa adanya.
   */
  addWorkingDays(date: Date, n: number): Date {
    const step = n < 0 ? -1 : 1;
    let remaining = Math.abs(n);
    let cur = date;
    while (remaining > 0) {
      cur = this.addCalendarDays(cur, step);
      if (this.isWorkingDay(cur)) remaining--;
    }
    return cur;
  }

  /** Tambah `n` bulan pada tanggal yang sama; bila tidak ada, hari terakhir bulan itu (31 Agu + 6 → 28/29 Feb). */
  addMonths(date: Date, n: number): Date {
    const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + n;
    const year = Math.floor(total / 12);
    const month = total - year * 12; // 0-based
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(
      Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)),
    );
  }

  /** Selisih hari kalender `a - b`. */
  diffCalendarDays(a: Date, b: Date): number {
    return Math.round((a.getTime() - b.getTime()) / DAY_MS);
  }
}
