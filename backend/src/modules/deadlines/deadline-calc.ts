import type { WorkingDayCalculator } from '../../common/time/working-day-calculator';

export interface RuleTerms {
  direction: string;
  amount: number | null;
  unit: string;
}

/**
 * Hitung `due_date` dari tanggal peristiwa (BE spec §7.3). Murni: tidak memanggil clock.
 * Mengembalikan `null` bila angka rule belum diisi (mis. SLA belum dikonfigurasi): tidak ada estimasi.
 */
export function computeDueDate(
  rule: RuleTerms,
  eventDate: Date,
  calc: WorkingDayCalculator,
): Date | null {
  if (rule.amount === null || rule.amount === undefined) return null;
  const n = rule.direction === 'sebelum' ? -rule.amount : rule.amount;
  switch (rule.unit) {
    case 'hari_kerja':
      return calc.addWorkingDays(eventDate, n);
    case 'hari_kalender':
      return calc.addCalendarDays(eventDate, n);
    case 'bulan':
      return calc.addMonths(eventDate, n);
    default:
      return null;
  }
}
