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
import { ComplaintDto, ComplaintPageDto } from '../../contracts/responses';
import {
  CreateComplaintDto,
  ListComplaintsDto,
  UpdateComplaintDto,
} from './complaints.dto';
import { ComplaintsService } from './complaints.service';
import {
  ComplaintCtx,
  ComplaintStatus,
  complaintMachine,
} from './complaints.state';

/** Tiket komplain klien (FR-CP-01). Status hanya lewat transisi. */
@ApiTags('complaints')
@SkipAudit()
@Controller('complaints')
export class ComplaintsController extends StateMachineController<
  ComplaintStatus,
  ComplaintCtx
> {
  constructor(
    private readonly complaints: ComplaintsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'complaints',
    subject: 'Complaint',
    machine: complaintMachine,
    load: (id: bigint, tx: DbTx) => this.complaints.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: ComplaintStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.complaints.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'Complaint')
  @ApiOkResponse({ type: ComplaintPageDto })
  list(@Query() q: ListComplaintsDto, @CurrentAbility() ability: AppAbility) {
    return this.complaints.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Complaint')
  @ApiOkResponse({ type: ComplaintDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.complaints.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'Complaint')
  @ApiCreatedResponse({ type: ComplaintDto })
  create(
    @Body() dto: CreateComplaintDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.complaints.create(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Complaint')
  @ApiOkResponse({ type: ComplaintDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateComplaintDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.complaints.update(parseId(id), dto, user, ability);
  }
}
