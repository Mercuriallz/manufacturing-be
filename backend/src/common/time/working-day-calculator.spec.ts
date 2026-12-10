import {
  toIsoDate,
  utcDate,
  WorkingDayCalculator,
} from './working-day-calculator';

const iso = (d: Date) => toIsoDate(d);
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

// Libur nasional + cuti bersama contoh (bukan SKB resmi), cukup untuk menguji perilaku kalkulator.
const HOLIDAYS = ['2026-08-17', '2026-12-25', '2026-12-24', '2027-01-01'];
const calc = new WorkingDayCalculator({ holidays: HOLIDAYS });

describe('WorkingDayCalculator.isWorkingDay', () => {
  it.each([
    ['2026-08-14', true], // Jumat
    ['2026-08-15', false], // Sabtu
    ['2026-08-16', false], // Minggu
    ['2026-08-17', false], // libur nasional (Senin)
    ['2026-08-18', true],
  ])('%s → %s', (date, expected) => {
    expect(calc.isWorkingDay(d(date))).toBe(expected);
  });

  it('Sabtu menjadi hari kerja bila dikonfigurasi', () => {
    const sat = new WorkingDayCalculator({
      holidays: [],
      workingDays: [1, 2, 3, 4, 5, 6],
    });
    expect(sat.isWorkingDay(d('2026-08-15'))).toBe(true);
    expect(sat.isWorkingDay(d('2026-08-16'))).toBe(false);
  });
});

describe('WorkingDayCalculator.addWorkingDays', () => {
  it.each([
    // [mulai, n, hasil, keterangan]
    [
      '2026-08-10',
      1,
      '2026-08-11',
      'hari biasa; hari ke-1 = hari SETELAH peristiwa',
    ],
    ['2026-08-10', 0, '2026-08-10', 'n = 0 tidak bergeser'],
    [
      '2026-08-14',
      1,
      '2026-08-18',
      'melewati Sabtu, Minggu, dan libur Senin 17 Agu',
    ],
    [
      '2026-08-15',
      1,
      '2026-08-18',
      'mulai dari Sabtu: Minggu dan libur dilewati',
    ],
    ['2026-08-13', 3, '2026-08-19', 'Kamis +3 melewati akhir pekan dan libur'],
    [
      '2026-12-23',
      1,
      '2026-12-28',
      'cuti bersama 24 & libur 25 Des + akhir pekan',
    ],
    [
      '2026-12-22',
      7,
      '2027-01-05',
      'pergantian tahun: 24-25 Des dan 1 Jan 2027 libur',
    ],
    [
      '2026-01-05',
      30,
      '2026-02-16',
      '30 Hari Kerja tanpa libur = tepat 6 minggu',
    ],
  ])('%s +%i HK → %s (%s)', (start, n, expected) => {
    const c = start.startsWith('2026-01')
      ? new WorkingDayCalculator({ holidays: [] })
      : calc;
    expect(iso(c.addWorkingDays(d(start), n))).toBe(expected);
  });

  it('mundur: hari kerja sebelum, melewati libur dan akhir pekan', () => {
    expect(iso(calc.addWorkingDays(d('2026-08-18'), -1))).toBe('2026-08-14');
  });

  it('cuti bersama yang tidak dihitung libur menjadi hari kerja', () => {
    const noCuti = new WorkingDayCalculator({ holidays: ['2026-12-25'] }); // 24 Des bukan libur
    expect(iso(noCuti.addWorkingDays(d('2026-12-23'), 1))).toBe('2026-12-24');
  });
});

describe('WorkingDayCalculator.addMonths (clamp ke akhir bulan)', () => {
  it.each([
    ['2026-01-10', 6, '2026-07-10'], // Skenario UAT 4: notice 10 Jan → due 10 Jul
    ['2026-08-31', 6, '2027-02-28'], // Feb tidak kabisat
    ['2027-08-31', 6, '2028-02-29'], // Feb kabisat
    ['2026-01-31', 1, '2026-02-28'],
    ['2026-01-29', 1, '2026-02-28'],
    ['2028-01-30', 1, '2028-02-29'],
    ['2026-12-31', 2, '2027-02-28'], // lintas tahun
    ['2026-03-31', -1, '2026-02-28'], // mundur
    ['2026-05-31', 1, '2026-06-30'],
    ['2026-10-31', 12, '2027-10-31'],
  ])('%s + %i bulan → %s', (start, n, expected) => {
    expect(iso(calc.addMonths(d(start), n))).toBe(expected);
  });
});

describe('hari kalender', () => {
  it('addCalendarDays dan diffCalendarDays, termasuk lintas tahun', () => {
    expect(iso(calc.addCalendarDays(d('2026-12-30'), 7))).toBe('2027-01-06');
    expect(iso(calc.addCalendarDays(d('2026-01-10'), -180))).toBe('2025-07-14');
    expect(calc.diffCalendarDays(d('2026-07-17'), d('2026-07-10'))).toBe(7);
    expect(calc.diffCalendarDays(d('2026-07-03'), d('2026-07-10'))).toBe(-7);
  });

  it('tidak terpengaruh zona waktu proses', () => {
    const original = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      expect(iso(calc.addWorkingDays(utcDate(2026, 8, 14), 1))).toBe(
        '2026-08-18',
      );
      expect(iso(calc.addMonths(utcDate(2026, 8, 31), 6))).toBe('2027-02-28');
    } finally {
      process.env.TZ = original;
    }
  });
});
