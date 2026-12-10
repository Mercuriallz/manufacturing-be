import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Akses `system_settings` dengan cache pendek. Nilai bisnis dibaca dari sini, bukan konstanta (aturan emas #8). */
@Injectable()
export class SettingsService {
  private cache = new Map<string, { value: unknown; at: number }>();
  private static readonly TTL_MS = 30_000;

  constructor(private readonly prisma: PrismaService) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < SettingsService.TTL_MS)
      return hit.value as T;
    const row = await this.prisma.client.systemSetting.findUnique({
      where: { key },
    });
    const value = (row?.value ?? fallback) as T;
    this.cache.set(key, { value, at: Date.now() });
    return value;
  }

  invalidate(key?: string) {
    if (key) this.cache.delete(key);
    else this.cache.clear();
  }
}
