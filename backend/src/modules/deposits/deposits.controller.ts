import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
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
import { DepositDto, DepositPageDto } from '../../contracts/responses';
import {
  ListDepositsDto,
  RecordTransferDto,
  SetCommitmentDto,
} from './deposits.dto';
import { DepositsService } from './deposits.service';
import { DepositCtx, DepositStatus, depositMachine } from './deposits.state';

/** Deposit PO Induk (FR-FN-04..07). Baris dibuat oleh invoice Deposit; status hanya lewat transisi. */
@ApiTags('finance')
@SkipAudit()
@Controller('deposits')
export class DepositsController extends StateMachineController<
  DepositStatus,
  DepositCtx
> {
  constructor(
    private readonly deposits: DepositsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'deposits',
    subject: 'Deposit',
    machine: depositMachine,
    load: (id: bigint, tx: DbTx) => this.deposits.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: DepositStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.deposits.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'Deposit')
  @ApiOkResponse({ type: DepositPageDto })
  list(@Query() q: ListDepositsDto, @CurrentAbility() ability: AppAbility) {
    return this.deposits.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Deposit')
  @ApiOkResponse({ type: DepositDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.deposits.get(parseId(id), ability);
  }

  @Post(':id/commitment')
  @HttpCode(200)
  @CheckAbility('verify', 'Deposit')
  @ApiOkResponse({ type: DepositDto })
  setCommitment(
    @Param('id') id: string,
    @Body() dto: SetCommitmentDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.deposits.setCommitment(parseId(id), dto, user, ability);
  }

  @Post(':id/transfers')
  @CheckAbility('update', 'Deposit')
  @ApiCreatedResponse({ description: 'Transaksi pengembalian dicatat.' })
  recordTransfer(
    @Param('id') id: string,
    @Body() dto: RecordTransferDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.deposits.recordTransfer(parseId(id), dto, user, ability);
  }
}
