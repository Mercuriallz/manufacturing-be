import { dailyCron } from './daily-cron';

describe('dailyCron', () => {
  it('mengubah jam konfigurasi menjadi cron', () => {
    expect(dailyCron('07:00')).toBe('0 7 * * *');
    expect(dailyCron('6:30')).toBe('30 6 * * *');
  });
  it('nilai rusak kembali ke 07:00', () => {
    expect(dailyCron('pagi')).toBe('0 7 * * *');
  });
});
