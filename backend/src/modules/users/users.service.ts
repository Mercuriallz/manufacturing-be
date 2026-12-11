import { ForbiddenException, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { ActivityLogService } from '../../common/audit/activity-log.service';
import type { AuthUser } from '../../common/auth/auth.types';
import type { AppAbility } from '../../common/authz/ability.factory';
import {
  accessibleWhere,
  canUnrestricted,
} from '../../common/authz/accessible';
import { BusinessRuleError } from '../../common/errors/business-rule.error';
import { notFound } from '../../common/http/ids';
import { paginated, skipTake } from '../../common/pagination/pagination';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { ClockService } from '../../common/time/clock.service';
import { Prisma } from '../../generated/prisma/client';
import { CreateUserDto, ListUsersDto, UpdateUserDto } from './users.dto';

const PIC = 'PIC_TEKNIS';
/** Field aman untuk API: tidak pernah memuat hash password, secret TOTP, atau penghitung lockout. */
const SAFE = {
  id: true,
  name: true,
  email: true,
  phoneWa: true,
  userKind: true,
  supervisorId: true,
  isActive: true,
  totpEnabled: true,
  // relasi nested tidak ikut tersaring soft delete otomatis, jadi `deletedAt: null` wajib eksplisit
  userRolesByUser: {
    where: { deletedAt: null },
    select: { role: { select: { code: true, name: true } } },
  },
} satisfies Prisma.UserSelect;

const flatten = <
  T extends { userRolesByUser: { role: { code: string; name: string } }[] },
>(
  u: T,
) => {
  const { userRolesByUser, ...rest } = u;
  return { ...rest, roles: userRolesByUser.map((r) => r.role) };
};

const fail = (code: string, message: string): never => {
  throw new BusinessRuleError(code, message, [{ code, message }]);
};

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
    private readonly clock: ClockService,
  ) {}

  async directory(role?: string) {
    const rows = await this.prisma.client.user.findMany({
      where: {
        isActive: true,
        ...(role
          ? {
              userRolesByUser: {
                some: { deletedAt: null, role: { code: role } },
              },
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        userRolesByUser: {
          where: { deletedAt: null },
          select: { role: { select: { code: true } } },
        },
      },
      orderBy: { name: 'asc' },
      take: 500,
    });
    return {
      data: rows.map((u) => ({
        id: u.id,
        name: u.name,
        roles: u.userRolesByUser.map((r) => r.role.code),
      })),
    };
  }

  /**
   * Daftar pengguna. Yang punya izin penuh (Direktur) melihat semua. Peran ber-scope `assigned` (Manager Operasional)
   * hanya melihat daftar PIC Teknis, secukupnya untuk menunjuk PIC (FR-UA-04), bukan seluruh akun.
   */
  async list(q: ListUsersDto, ability: AppAbility) {
    const full = canUnrestricted(ability, 'read', 'User');
    const filters: Prisma.UserWhereInput[] = [];
    if (!full)
      filters.push({
        userRolesByUser: { some: { deletedAt: null, role: { code: PIC } } },
      });
    if (q.role)
      filters.push({
        userRolesByUser: { some: { deletedAt: null, role: { code: q.role } } },
      });
    if (q.isActive !== undefined) filters.push({ isActive: q.isActive });
    if (q.q)
      filters.push({
        OR: [
          { name: { contains: q.q, mode: 'insensitive' } },
          { email: { contains: q.q, mode: 'insensitive' } },
        ],
      });
    const where = { AND: filters };
    const [rows, total] = await Promise.all([
      this.prisma.client.user.findMany({
        where,
        select: SAFE,
        orderBy: { id: 'asc' },
        ...skipTake(q),
      }),
      this.prisma.client.user.count({ where }),
    ]);
    return paginated(rows.map(flatten), total, q);
  }

  async get(id: bigint, ability: AppAbility) {
    const full = canUnrestricted(ability, 'read', 'User');
    const row = await this.prisma.client.user.findFirst({
      where: {
        id,
        ...(full
          ? {}
          : {
              userRolesByUser: {
                some: { deletedAt: null, role: { code: PIC } },
              },
            }),
      },
      select: SAFE,
    });
    return row ? flatten(row) : notFound('Pengguna');
  }

  private async rolesOf(tx: DbTx, userId: bigint) {
    const rows = await tx.userRole.findMany({
      where: { userId },
      select: { role: { select: { code: true } } },
    });
    return rows.map((r) => r.role.code);
  }

  /** Non-Direktur (Manager Operasional) hanya boleh mengelola akun PIC Teknis. */
  private assertManageable(
    tx: DbTx,
    ability: AppAbility,
    targetRoles: string[],
    what: string,
  ) {
    if (canUnrestricted(ability, 'update', 'User')) return;
    if (!targetRoles.length || targetRoles.some((r) => r !== PIC))
      throw new ForbiddenException(
        `Anda hanya berhak ${what} akun PIC Teknis.`,
      );
  }

  async create(dto: CreateUserDto, ability: AppAbility) {
    return this.prisma.client.$transaction(async (tx) => {
      this.assertManageable(tx, ability, dto.roleCodes, 'menambah');
      if (
        await tx.user.findFirst({
          where: { email: dto.email },
          select: { id: true },
        })
      )
        fail('EMAIL_TAKEN', 'Email sudah terdaftar.');
      const roles = await tx.role.findMany({
        where: { code: { in: dto.roleCodes } },
      });
      const user = await tx.user.create({
        data: {
          name: dto.name,
          email: dto.email,
          phoneWa: dto.phoneWa,
          supervisorId: dto.supervisorId ? BigInt(dto.supervisorId) : undefined,
          userKind: dto.roleCodes.every((r) => r === PIC || r === 'FINANCE')
            ? 'pelaksana'
            : 'pengawasan',
          passwordHash: await argon2.hash(dto.password),
          userRolesByUser: { create: roles.map((r) => ({ roleId: r.id })) },
        },
        select: SAFE,
      });
      await this.activity.record(
        {
          entityType: 'users',
          entityId: user.id,
          action: 'user.created',
          after: { email: user.email, roles: dto.roleCodes },
        },
        tx,
      );
      return flatten(user);
    });
  }

  async update(
    id: bigint,
    dto: UpdateUserDto,
    ability: AppAbility,
    actor: AuthUser,
  ) {
    return this.prisma.client.$transaction(async (tx) => {
      const before = await tx.user.findFirst({
        where: { id },
        select: { ...SAFE },
      });
      if (!before) return notFound('Pengguna');
      this.assertManageable(
        tx,
        ability,
        await this.rolesOf(tx, id),
        'mengubah',
      );
      if (dto.isActive === false && id === actor.id)
        fail(
          'CANNOT_DEACTIVATE_SELF',
          'Anda tidak dapat menonaktifkan akun Anda sendiri.',
        );
      if (dto.isActive === false) await this.assertNotLastDirector(tx, id);
      const after = await tx.user.update({
        where: { id },
        data: {
          ...dto,
          supervisorId:
            dto.supervisorId === undefined
              ? undefined
              : dto.supervisorId === null
                ? null
                : BigInt(dto.supervisorId),
        },
        select: SAFE,
      });
      // akun nonaktif kehilangan sesi aktifnya saat itu juga
      if (dto.isActive === false)
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: this.clock.now() },
        });
      await this.activity.record(
        {
          entityType: 'users',
          entityId: id,
          action: dto.isActive === false ? 'user.deactivated' : 'user.updated',
          before: flatten(before),
          after: flatten(after),
        },
        tx,
      );
      return flatten(after);
    });
  }

  /** Selalu harus tersisa minimal satu Direktur aktif, supaya konfigurasi tetap bisa dikelola. */
  private async assertNotLastDirector(tx: DbTx, removing: bigint) {
    if (!(await this.rolesOf(tx, removing)).includes('DIR')) return;
    const others = await tx.user.count({
      where: {
        id: { not: removing },
        isActive: true,
        userRolesByUser: { some: { deletedAt: null, role: { code: 'DIR' } } },
      },
    });
    if (others === 0)
      fail(
        'LAST_DIRECTOR',
        'Tidak boleh menghapus atau menonaktifkan Direktur aktif terakhir.',
      );
  }

  /** Mengganti peran: hanya Direktur (izin penuh). Sesi aktif dicabut agar izin baru berlaku di login berikutnya. */
  async setRoles(
    id: bigint,
    roleCodes: string[],
    ability: AppAbility,
    actor: AuthUser,
  ) {
    if (!canUnrestricted(ability, 'update', 'UserRole'))
      throw new ForbiddenException(
        'Hanya Direktur yang dapat mengubah peran pengguna.',
      );
    await this.prisma.client.$transaction(async (tx) => {
      if (!(await tx.user.findFirst({ where: { id }, select: { id: true } })))
        return notFound('Pengguna');
      const before = await this.rolesOf(tx, id);
      if (before.includes('DIR') && !roleCodes.includes('DIR')) {
        if (id === actor.id)
          fail(
            'CANNOT_DEMOTE_SELF',
            'Anda tidak dapat mencabut peran Direktur dari akun Anda sendiri.',
          );
        await this.assertNotLastDirector(tx, id);
      }
      const roles = await tx.role.findMany({
        where: { code: { in: roleCodes } },
      });
      // user_roles memakai PK (user, role) dan soft delete: hanya selisihnya yang diubah, yang pernah dicabut dihidupkan lagi
      const keep = roles.filter((r) => !before.includes(r.code));
      await tx.userRole.deleteMany({
        where: { userId: id, role: { code: { notIn: roleCodes } } },
      });
      await tx.userRole.updateMany({
        where: {
          userId: id,
          roleId: { in: keep.map((r) => r.id) },
          deletedAt: { not: null },
        },
        data: { deletedAt: null },
      });
      const present = await tx.userRole.findMany({
        where: { userId: id },
        select: { roleId: true },
      });
      const have = new Set(present.map((p) => p.roleId));
      await tx.userRole.createMany({
        data: roles
          .filter((r) => !have.has(r.id))
          .map((r) => ({ userId: id, roleId: r.id })),
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      await this.activity.record(
        {
          entityType: 'users',
          entityId: id,
          action: 'user.roles_changed',
          before: { roles: before },
          after: { roles: roleCodes },
        },
        tx,
      );
    });
    return this.get(id, ability); // setelah commit, supaya terbaca
  }

  async listRoles(ability: AppAbility) {
    return this.prisma.client.role.findMany({
      where: accessibleWhere(ability, 'read', 'Role'),
      include: {
        rolePermissionsByRole: {
          where: { deletedAt: null },
          select: { module: true, action: true, scope: true },
          orderBy: [{ module: 'asc' }, { action: 'asc' }],
        },
      },
      orderBy: { id: 'asc' },
    });
  }

  /** Ganti seluruh izin satu peran (FR-UA-03). Perubahan dicatat sebelum/sesudah; sesi pengguna peran itu dicabut. */
  async setPermissions(
    roleId: bigint,
    permissions: { module: string; action: string; scope: string }[],
    ability: AppAbility,
  ) {
    if (!canUnrestricted(ability, 'update', 'RolePermission'))
      throw new ForbiddenException(
        'Hanya Direktur yang dapat mengubah izin peran.',
      );
    return this.prisma.client.$transaction(async (tx) => {
      const role = await tx.role.findFirst({ where: { id: roleId } });
      if (!role) return notFound('Peran');
      const unique = permissions.filter(
        (p, i) =>
          permissions.findIndex(
            (q) =>
              q.module === p.module &&
              q.action === p.action &&
              q.scope === p.scope,
          ) === i,
      );
      // pengaman terkunci: Direktur harus tetap bisa mengelola konfigurasi pengguna
      if (
        role.code === 'DIR' &&
        !unique.some(
          (p) =>
            p.module === 'users_config' &&
            p.action === 'manage' &&
            p.scope === 'all',
        )
      )
        fail(
          'DIRECTOR_LOCKOUT',
          'Direktur harus tetap memiliki izin Kelola pada modul Konfigurasi & Pengguna.',
        );
      const before = await tx.rolePermission.findMany({
        where: { roleId },
        select: { module: true, action: true, scope: true },
      });
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({
        data: unique.map((p) => ({ roleId, ...p })),
      });
      await tx.session.updateMany({
        where: {
          revokedAt: null,
          user: { userRolesByUser: { some: { roleId, deletedAt: null } } },
        },
        data: { revokedAt: this.clock.now() },
      });
      await this.activity.record(
        {
          entityType: 'roles',
          entityId: roleId,
          action: 'role.permissions_changed',
          before: { permissions: before },
          after: { permissions: unique },
        },
        tx,
      );
      return { roleId, count: unique.length };
    });
  }
}
