import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import {
  ProductionBatchDto,
  ProductionBatchPageDto,
  QcRecordDto,
  QcRecordPageDto,
  RetainedSampleDto,
  RetainedSamplePageDto,
} from '../../contracts/responses';
import {
  CreateBatchDto,
  CreateRetainedDto,
  ExcessApprovalDto,
  ListBatchesDto,
  ListQcDto,
  ListRetainedDto,
  SetBatchDelayReasonDto,
  UpdateBatchDto,
  UpdateQcDto,
  UpdateRetainedDto,
} from './batches.dto';
import { BatchesService } from './batches.service';
import { BatchCtx, BatchStatus, batchMachine } from './batches.state';
import { QcService } from './qc.service';
import { QcCtx, QcStatus, qcMachine } from './qc.state';

/** Batch produksi (FR-OP-03). Status hanya lewat transisi. */
@ApiTags('production')
@SkipAudit()
@Controller('production-batches')
export class BatchesController extends StateMachineController<
  BatchStatus,
  BatchCtx
> {
  constructor(
    private readonly batches: BatchesService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'production_batches',
    subject: 'ProductionBatch',
    machine: batchMachine,
    load: (id: bigint, tx: DbTx) => this.batches.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: BatchStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.batches.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'ProductionBatch')
  @ApiOkResponse({ type: ProductionBatchPageDto })
  list(@Query() q: ListBatchesDto, @CurrentAbility() ability: AppAbility) {
    return this.batches.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'ProductionBatch')
  @ApiOkResponse({ type: ProductionBatchDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.batches.get(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'ProductionBatch')
  @ApiCreatedResponse({ type: ProductionBatchDto })
  create(
    @Body() dto: CreateBatchDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.batches.create(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'ProductionBatch')
  @ApiOkResponse({ type: ProductionBatchDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBatchDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.batches.update(parseId(id), dto, ability);
  }

  @Put(':id/delay-reason')
  @CheckAbility('update', 'ProductionBatch')
  @ApiOkResponse({ type: ProductionBatchDto })
  setDelayReason(
    @Param('id') id: string,
    @Body() dto: SetBatchDelayReasonDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.batches.setDelayReason(parseId(id), dto, ability);
  }

  @Post(':id/excess-approval')
  @HttpCode(200)
  @CheckAbility('update', 'ProductionBatch')
  @ApiOkResponse({ type: ProductionBatchDto })
  approveExcess(
    @Param('id') id: string,
    @Body() dto: ExcessApprovalDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.batches.approveExcess(parseId(id), dto, user, ability);
  }
}

/** Pemeriksaan QC per Batch (FR-QC-01); percobaan ulang = catatan baru. */
@ApiTags('qc')
@SkipAudit()
@Controller('qc-records')
export class QcController extends StateMachineController<QcStatus, QcCtx> {
  constructor(
    private readonly qc: QcService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'qc_records',
    subject: 'QcRecord',
    machine: qcMachine,
    load: (id: bigint, tx: DbTx) => this.qc.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: QcStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.qc.persistTransition(id, to, tx, input),
  };

  @Get()
  @CheckAbility('read', 'QcRecord')
  @ApiOkResponse({ type: QcRecordPageDto })
  list(@Query() q: ListQcDto, @CurrentAbility() ability: AppAbility) {
    return this.qc.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'QcRecord')
  @ApiOkResponse({ type: QcRecordDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.qc.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'QcRecord')
  @ApiOkResponse({ type: QcRecordDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateQcDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.qc.update(parseId(id), dto, ability);
  }
}

/** Retained sample per Batch (FR-QC-02). */
@ApiTags('qc')
@SkipAudit()
@Controller('retained-samples')
export class RetainedSamplesController {
  constructor(private readonly qc: QcService) {}

  @Get()
  @CheckAbility('read', 'RetainedSample')
  @ApiOkResponse({ type: RetainedSamplePageDto })
  list(@Query() q: ListRetainedDto, @CurrentAbility() ability: AppAbility) {
    return this.qc.listRetained(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'RetainedSample')
  @ApiOkResponse({ type: RetainedSampleDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.qc.getRetained(parseId(id), ability);
  }

  @Post()
  @CheckAbility('create', 'RetainedSample')
  @ApiCreatedResponse({ type: RetainedSampleDto })
  create(
    @Body() dto: CreateRetainedDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.qc.createRetained(dto, user, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'RetainedSample')
  @ApiOkResponse({ type: RetainedSampleDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateRetainedDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.qc.updateRetained(parseId(id), dto, ability);
  }
}
