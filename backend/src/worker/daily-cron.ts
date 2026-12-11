/** "07:00" → cron `0 7 * * *`. Jam harian dari `system_settings.scheduler.daily_run_at` (konfigurasi, bukan konstanta). */
export function dailyCron(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  const h = m ? Number(m[1]) : 7;
  const min = m ? Number(m[2]) : 0;
  return `${min} ${h} * * *`;
}
