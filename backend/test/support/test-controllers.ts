import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { ActivityLogService } from '../../src/common/audit/activity-log.service';
import { Audit } from '../../src/common/audit/audit.decorators';
import { CurrentUser } from '../../src/common/auth/current-user.decorator';
import type { AuthUser } from '../../src/common/auth/auth.types';
import { accessibleWhere } from '../../src/common/authz/accessible';
import type { AppAbility } from '../../src/common/authz/ability.factory';
import { CheckAbility } from '../../src/common/authz/check-ability.decorator';
import { CurrentAbility } from '../../src/common/authz/current-ability.decorator';
import { PrismaService } from '../../src/common/prisma/prisma.service';
import {
  defineMachine,
  StateMachineController,
  TransitionService,
  TransitionTarget,
} from '../../src/common/state-machine';

// ───────── state machine uji (entitas in-memory) ─────────
type S = 'draft' | 'verifikasi' | 'aktif';
interface Ctx {
  verified: boolean;
}
export const thingStore = new Map<string, { status: S; verified: boolean }>();

export const thingMachine = defineMachine<S, Ctx>('thing', {
  draft: { submit: { to: 'verifikasi' } },
  verifikasi: {
    verify_ok: {
      to: 'aktif',
      permission: { action: 'verify', subject: 'PurchaseOrder' },
      blockedCode: 'THING_NOT_READY',
      blockedMessage: 'Dokumen belum bisa diaktifkan.',
      guard: (c) =>
        c.verified || [
          {
            code: 'NOT_VERIFIED',
            message: 'Verifikasi dokumen belum selesai',
            ref: { type: 'thing', id: '1' },
          },
        ],
    },
    request_revision: { to: 'draft' },
  },
});

@Controller('test-things')
export class TestThingsController extends StateMachineController<S, Ctx> {
  protected readonly target: TransitionTarget<S, Ctx> = {
    entityType: 'test_things',
    subject: 'PurchaseOrder',
    machine: thingMachine,
    load: (id) => {
      const t = thingStore.get(String(id));
      if (!t) throw new NotFoundException('Data tidak ditemukan.');
      return Promise.resolve({
        status: t.status,
        ctx: { verified: t.verified },
      });
    },
    persist: (id, to) => {
      thingStore.get(String(id))!.status = to;
      return Promise.resolve({ id, status: to });
    },
  };
  constructor(protected readonly transitions: TransitionService) {
    super();
  }
}

// ───────── controller uji untuk audit, authz, validasi ─────────
class CreateClientDto extends createZodDto(
  z.object({ clientCode: z.string().min(1), legalName: z.string().min(1) }),
) {}
class PatchClientDto extends createZodDto(
  z.object({ legalName: z.string().min(1) }),
) {}

@Controller('test-clients')
@Audit({ entityType: 'clients' })
export class TestClientsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityLogService,
  ) {}

  @Post()
  @CheckAbility('create', 'Client')
  create(@Body() dto: CreateClientDto) {
    return this.prisma.client.client.create({
      data: { ...dto, entityType: 'perorangan' },
    });
  }

  @Patch(':id')
  @CheckAbility('update', 'Client')
  async update(@Param('id') id: string, @Body() dto: PatchClientDto) {
    const before = await this.prisma.client.client.findUniqueOrThrow({
      where: { id: BigInt(id) },
    });
    this.activity.captureBefore(before);
    return this.prisma.client.client.update({
      where: { id: BigInt(id) },
      data: dto,
    });
  }

  @Get('products')
  @CheckAbility('read', 'Product')
  products(@CurrentAbility() ability: AppAbility) {
    return this.prisma.client.product.findMany({
      where: accessibleWhere(ability, 'read', 'Product'),
      select: { id: true, name: true },
    });
  }

  @Get('whoami')
  whoami(@CurrentUser() user: AuthUser) {
    return { id: user.id, roles: user.roles };
  }
}
