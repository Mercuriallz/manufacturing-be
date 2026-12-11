import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import { BpomDetailDto, BpomDto, BpomPageDto } from '../../contracts/responses';
import { CreateBpomDto, ListBpomDto, UpdateBpomDto } from './bpom.dto';
import { BpomService } from './bpom.service';
import { BpomCtx, BpomStatus, bpomMachine } from './bpom.state';

/** Notifikasi BPOM per produk (FR-BP-01..04). Pencatatan audit dilakukan service. */
@ApiTags('bpom')
@SkipAudit()
@Controller('bpom-notifications')
export class BpomController extends StateMachineController<
  BpomStatus,
  BpomCtx
> {
  constructor(
    private readonly bpom: BpomService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'bpom_notifications',
    subject: 'BpomNotification',
    machine: bpomMachine,
    load: (id: bigint, tx: DbTx) => this.bpom.loadForTransition(id, tx),
    persist: async (
      id: bigint,
      to: BpomStatus,
      tx: DbTx,
      input: { action: string; user: AuthUser },
    ) => {
      await this.bpom.onTransition(tx, id, input.action, input.user);
      return tx.bpomNotification.update({
        where: { id },
        data: { status: to },
      });
    },
  };

  @Post()
  @CheckAbility('create', 'BpomNotification')
  @ApiCreatedResponse({ type: BpomDto })
  create(
    @Body() dto: CreateBpomDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bpom.create(dto, ability, user);
  }

  @Get()
  @CheckAbility('read', 'BpomNotification')
  @ApiOkResponse({ type: BpomPageDto })
  list(@Query() q: ListBpomDto, @CurrentAbility() ability: AppAbility) {
    return this.bpom.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'BpomNotification')
  @ApiOkResponse({ type: BpomDetailDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.bpom.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'BpomNotification')
  @ApiOkResponse({ type: BpomDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBpomDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.bpom.update(parseId(id), dto, ability, user);
  }
}
