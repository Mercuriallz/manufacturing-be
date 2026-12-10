import { Injectable } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';

export const APP_TZ = 'Asia/Jakarta';

/** Satu-satunya sumber "sekarang" di logika bisnis; mudah di-mock di test. */
@Injectable()
export class ClockService {
  now(): Date {
    return new Date();
  }

  /** Tanggal kalender hari ini di Asia/Jakarta, sebagai Date UTC-midnight (sama seperti kolom @db.Date dari Prisma). */
  today(): Date {
    return new Date(
      `${formatInTimeZone(this.now(), APP_TZ, 'yyyy-MM-dd')}T00:00:00.000Z`,
    );
  }
}
