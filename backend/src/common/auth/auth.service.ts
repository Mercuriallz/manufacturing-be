import {
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ClockService } from '../time/clock.service';
import type { AuthUser } from './auth.types';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface SessionPolicy {
  idleMs: number;
  absoluteMs: number;
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly clock: ClockService,
  ) {}

  async policy(): Promise<SessionPolicy> {
    const [idleMin, absHours] = await Promise.all([
      this.settings.get<number>('auth.idle_timeout_minutes', 30),
      this.settings.get<number>('auth.absolute_timeout_hours', 12),
    ]);
    return { idleMs: idleMin * 60_000, absoluteMs: absHours * 3_600_000 };
  }

  /** Verifikasi kredensial + lockout sementara (BE spec §5.1). Mengembalikan token sesi mentah (hanya hash-nya yang disimpan). */
  async login(
    email: string,
    password: string,
    meta: { ip?: string; userAgent?: string },
  ) {
    const now = this.clock.now();
    const user = await this.prisma.client.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    if (!user || !user.passwordHash) {
      // verifikasi dummy agar waktu respons tidak membedakan akun ada/tidak
      this.dummyHash ??= argon2.hash('dummy-password-for-timing');
      await argon2.verify(await this.dummyHash, password).catch(() => false);
      throw new UnauthorizedException('Email atau kata sandi salah.');
    }

    if (user.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.ceil(
        (user.lockedUntil.getTime() - now.getTime()) / 60_000,
      );
      throw new HttpException(
        `Akun dikunci sementara. Coba lagi dalam ${minutes} menit.`,
        429,
      );
    }

    const ok =
      user.isActive &&
      (await argon2.verify(user.passwordHash, password).catch(() => false));
    if (!ok) {
      const [max, lockMin] = await Promise.all([
        this.settings.get<number>('auth.max_failed_logins', 5),
        this.settings.get<number>('auth.lockout_minutes', 15),
      ]);
      const failed = user.failedLoginCount + 1;
      await this.prisma.client.user.update({
        where: { id: user.id },
        data:
          failed >= max
            ? {
                failedLoginCount: 0,
                lockedUntil: new Date(now.getTime() + lockMin * 60_000),
              }
            : { failedLoginCount: failed },
      });
      throw new UnauthorizedException('Email atau kata sandi salah.');
    }

    // Gagal tertutup: TOTP belum diimplementasikan, jadi akun dengan 2FA aktif tidak boleh masuk tanpa 2FA.
    if (user.totpEnabled)
      throw new HttpException('Verifikasi 2FA belum tersedia.', 501);

    const policy = await this.policy();
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    await this.prisma.client.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    await this.prisma.client.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        expiresAt: new Date(now.getTime() + policy.absoluteMs),
        lastSeenAt: now,
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 255),
      },
    });
    return { token, csrf, userId: user.id, maxAgeMs: policy.absoluteMs };
  }

  /** Cari sesi valid (belum dicabut, belum lewat batas absolut/idle). Menggeser `last_seen_at` paling cepat tiap 60 detik. */
  async authenticate(token: string): Promise<AuthUser | null> {
    const now = this.clock.now();
    const session = await this.prisma.client.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: {
        user: {
          include: {
            userRolesByUser: {
              where: { deletedAt: null },
              include: { role: true },
            },
          },
        },
      },
    });
    if (!session || session.revokedAt || session.expiresAt <= now) return null;
    const { user } = session;
    if (user.deletedAt || !user.isActive) return null;

    const policy = await this.policy();
    const lastSeen = session.lastSeenAt ?? session.createdAt;
    if (now.getTime() - lastSeen.getTime() > policy.idleMs) {
      await this.prisma.client.session.update({
        where: { id: session.id },
        data: { revokedAt: now },
      });
      return null;
    }
    if (now.getTime() - lastSeen.getTime() > 60_000) {
      await this.prisma.client.session.update({
        where: { id: session.id },
        data: { lastSeenAt: now },
      });
    }

    const roles = user.userRolesByUser.map((ur) => ur.role);
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      userKind: user.userKind,
      roles: roles.map((r) => r.code),
      roleIds: roles.map((r) => r.id),
      sessionId: session.id,
    };
  }

  async logout(sessionId: bigint) {
    await this.prisma.client.session.update({
      where: { id: sessionId },
      data: { revokedAt: this.clock.now() },
    });
  }
}
