import { Ability, AbilityBuilder } from '@casl/ability';
import { createPrismaAbility, PrismaQuery } from '@casl/prisma';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { MODEL_TABLES } from './model-tables';
import {
  ACTION_MAP,
  MODULE_SUBJECTS,
  NO_CREATE_WHEN_ASSIGNED,
  REFERENCE_READ_SUBJECTS,
} from './modules';

export type AppAbility = Ability<[string, string], PrismaQuery>;

@Injectable()
export class AbilityFactory {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bangun ability dari `role_permissions` (BE spec §5.2). Scope:
   * - `all`: tanpa kondisi.
   * - `own`: `createdBy = user`.
   * - `assigned`: record yang menjadi `entity_id` pada task milik user (`tasks.pic_user_id`/`task_assignments` aktif)
   *   dengan `tasks.entity_type` = nama tabel (konvensi). Untuk subject `Task`: `picUserId = user`.
   */
  async build(user: AuthUser): Promise<AppAbility> {
    const perms = await this.prisma.client.rolePermission.findMany({
      where: { roleId: { in: user.roleIds } },
    });
    const needsAssigned = perms.some((p) => p.scope === 'assigned');
    const assigned = needsAssigned
      ? await this.assignedEntityIds(user.id)
      : new Map<string, bigint[]>();

    const { can, build } = new AbilityBuilder<AppAbility>(createPrismaAbility);

    for (const p of perms) {
      const subjects = MODULE_SUBJECTS[p.module] ?? [];
      const actions = ACTION_MAP[p.action] ?? [];
      for (const subject of subjects) {
        for (const action of actions) {
          if (p.scope === 'all') can(action, subject);
          else if (p.scope === 'own')
            can(action, subject, { createdBy: user.id } as never);
          else if (p.scope === 'assigned') {
            if (action === 'create' && NO_CREATE_WHEN_ASSIGNED.has(subject))
              continue;
            if (subject === 'Task')
              can(action, subject, { picUserId: user.id } as never);
            else if (subject === 'Project')
              // ditugaskan = punya tugas pada proyek itu, atau ditunjuk sebagai PIC CS/Legal/Ops proyeknya
              can(action, subject, {
                OR: [
                  { id: { in: assigned.get('projects') ?? [] } },
                  { picCsId: user.id },
                  { picLegalId: user.id },
                  { picOpsId: user.id },
                ],
              } as never);
            else if (MODEL_TABLES[subject])
              can(action, subject, {
                id: { in: assigned.get(MODEL_TABLES[subject]) ?? [] },
              } as never);
            else can(action, subject); // subject virtual (Dashboard/Report): cakupan dibatasi di query agregasi
          }
        }
      }
    }
    for (const subject of REFERENCE_READ_SUBJECTS) can('read', subject);
    can('read', 'Notification', { userId: user.id } as never);
    can('update', 'Notification', { userId: user.id } as never);

    return build();
  }

  /** Modul yang tampil di menu peran-peran user (`role_permissions.action = 'menu'`). Hanya tampilan; akses data tetap dari ability. */
  async menuModules(user: AuthUser): Promise<string[]> {
    const rows = await this.prisma.client.rolePermission.findMany({
      where: { roleId: { in: user.roleIds }, action: 'menu' },
      select: { module: true },
    });
    return [...new Set(rows.map((r) => r.module))];
  }

  /** Peta nama tabel → id entitas yang terkait task milik user (dasar scope `assigned`). */
  async assignedEntityIds(userId: bigint): Promise<Map<string, bigint[]>> {
    const tasks = await this.prisma.client.task.findMany({
      where: {
        status: { not: 'batal' },
        OR: [
          { picUserId: userId },
          { id: { in: await this.assignedTaskIds(userId) } },
        ],
      },
      select: { entityType: true, entityId: true },
    });
    const map = new Map<string, bigint[]>();
    for (const t of tasks)
      map.set(t.entityType, [...(map.get(t.entityType) ?? []), t.entityId]);
    return map;
  }

  private async assignedTaskIds(userId: bigint): Promise<bigint[]> {
    const rows = await this.prisma.client.taskAssignment.findMany({
      where: { assigneeId: userId, endedAt: null },
      select: { taskId: true },
    });
    return rows.map((r) => r.taskId);
  }
}
