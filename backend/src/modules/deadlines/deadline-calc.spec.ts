import {
  utcDate,
  WorkingDayCalculator,
} from '../../common/time/working-day-calculator';
import { computeDueDate } from './deadline-calc';

const calc = new WorkingDayCalculator({ holidays: ['2027-01-01'] });

describe('computeDueDate', () => {
  it('DL-01: 6 bulan dari tanggal pemberitahuan BPOM (UAT 4: 10 Jan -> 10 Jul)', () => {
    const d = computeDueDate(
      { direction: 'setelah', amount: 6, unit: 'bulan' },
      utcDate(2027, 1, 10),
      calc,
    );
    expect(d).toEqual(utcDate(2027, 7, 10));
  });

  it('bulan di-clamp ke akhir bulan (31 Agu + 6 -> 28 Feb)', () => {
    const d = computeDueDate(
      { direction: 'setelah', amount: 6, unit: 'bulan' },
      utcDate(2026, 8, 31),
      calc,
    );
    expect(d).toEqual(utcDate(2027, 2, 28));
  });

  it('DL-02: 30 Hari Kerja melewati akhir pekan dan libur', () => {
    const d = computeDueDate(
      { direction: 'setelah', amount: 30, unit: 'hari_kerja' },
      utcDate(2026, 12, 31),
      calc,
    );
    // 1 Jan libur; hari ke-1 = Senin 4 Jan; 30 HK -> Jumat 12 Feb 2027
    expect(d).toEqual(utcDate(2027, 2, 12));
  });

  it('DL-05: 7 Hari Kalender', () => {
    expect(
      computeDueDate(
        { direction: 'setelah', amount: 7, unit: 'hari_kalender' },
        utcDate(2027, 3, 1),
        calc,
      ),
    ).toEqual(utcDate(2027, 3, 8));
  });

  it('DL-07: dihitung mundur dari tanggal efektif (180 hari kalender sebelum)', () => {
    expect(
      computeDueDate(
        { direction: 'sebelum', amount: 180, unit: 'hari_kalender' },
        utcDate(2027, 12, 31),
        calc,
      ),
    ).toEqual(utcDate(2027, 7, 4));
  });

  it('angka rule kosong (SLA belum diisi) -> tanpa deadline', () => {
    expect(
      computeDueDate(
        { direction: 'setelah', amount: null, unit: 'hari_kerja' },
        utcDate(2027, 3, 1),
        calc,
      ),
    ).toBeNull();
  });
});
