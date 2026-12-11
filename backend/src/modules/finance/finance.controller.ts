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
import {
  InvoiceDto,
  InvoicePageDto,
  InvoiceRequestDto,
  InvoiceRequestPageDto,
  PaymentDto,
  PaymentPageDto,
} from '../../contracts/responses';
import {
  CreateInvoiceDto,
  CreateInvoiceRequestDto,
  CreatePaymentDto,
  ListInvoiceRequestsDto,
  ListInvoicesDto,
  ListPaymentsDto,
  UpdateInvoiceRequestDto,
  UpdatePaymentDto,
} from './finance.dto';
import {
  InvoiceCtx,
  InvoiceRequestCtx,
  InvoiceRequestStatus,
  InvoiceStatus,
  PaymentCtx,
  PaymentStatus,
  invoiceMachine,
  invoiceRequestMachine,
  paymentMachine,
} from './finance.state';
import { InvoiceRequestsService } from './invoice-requests.service';
import { InvoicesService } from './invoices.service';
import { PaymentsService } from './payments.service';

/** Permintaan invoice CS → Finance (FR-FN-01). Pencatatan audit dilakukan service. */
@ApiTags('finance')
@SkipAudit()
@Controller('invoice-requests')
export class InvoiceRequestsController extends StateMachineController<
  InvoiceRequestStatus,
  InvoiceRequestCtx
> {
  constructor(
    private readonly requests: InvoiceRequestsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'invoice_requests',
    subject: 'InvoiceRequest',
    machine: invoiceRequestMachine,
    load: (id: bigint, tx: DbTx) => this.requests.loadForTransition(id, tx),
    persist: async (
      id: bigint,
      to: InvoiceRequestStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => {
      await this.requests.onTransition(
        tx,
        id,
        input.action,
        input.user,
        input.note,
      );
      return tx.invoiceRequest.update({ where: { id }, data: { status: to } });
    },
  };

  @Post()
  @CheckAbility('submit', 'InvoiceRequest')
  @ApiCreatedResponse({ type: InvoiceRequestDto })
  create(
    @Body() dto: CreateInvoiceRequestDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.requests.create(dto, ability, user);
  }

  @Get()
  @CheckAbility('read', 'InvoiceRequest')
  @ApiOkResponse({ type: InvoiceRequestPageDto })
  list(
    @Query() q: ListInvoiceRequestsDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.requests.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'InvoiceRequest')
  @ApiOkResponse({ type: InvoiceRequestDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.requests.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('submit', 'InvoiceRequest')
  @ApiOkResponse({ type: InvoiceRequestDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateInvoiceRequestDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.requests.update(parseId(id), dto, ability);
  }
}

/** Invoice terbit dan statusnya (FR-FN-02). Penerbitan hanya oleh Finance. */
@ApiTags('finance')
@SkipAudit()
@Controller('invoices')
export class InvoicesController extends StateMachineController<
  InvoiceStatus,
  InvoiceCtx
> {
  constructor(
    private readonly invoices: InvoicesService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'invoices',
    subject: 'Invoice',
    machine: invoiceMachine,
    load: (id: bigint, tx: DbTx) => this.invoices.loadForTransition(id, tx),
    persist: async (
      id: bigint,
      to: InvoiceStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => {
      await this.invoices.onTransition(tx, id, input.action, input.note);
      return tx.invoice.update({ where: { id }, data: { status: to } });
    },
  };

  @Post()
  @CheckAbility('create', 'Invoice')
  @ApiCreatedResponse({ type: InvoiceDto })
  create(
    @Body() dto: CreateInvoiceDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.create(dto, ability, user);
  }

  @Get()
  @CheckAbility('read', 'Invoice')
  @ApiOkResponse({ type: InvoicePageDto })
  list(@Query() q: ListInvoicesDto, @CurrentAbility() ability: AppAbility) {
    return this.invoices.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Invoice')
  @ApiOkResponse({ type: InvoiceDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.invoices.get(parseId(id), ability);
  }
}

/** Pembayaran klien dan verifikasinya (FR-FN-03). Status invoice mengikuti pembayaran terverifikasi, tidak dipilih manual. */
@ApiTags('finance')
@SkipAudit()
@Controller('payments')
export class PaymentsController extends StateMachineController<
  PaymentStatus,
  PaymentCtx
> {
  constructor(
    private readonly payments: PaymentsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'payments',
    subject: 'Payment',
    machine: paymentMachine,
    load: (id: bigint, tx: DbTx) => this.payments.loadForTransition(id, tx),
    persist: (
      id: bigint,
      to: PaymentStatus,
      tx: DbTx,
      input: { action: string; note?: string; user: AuthUser },
    ) => this.payments.onDecision(tx, id, to, input.user, input.note),
  };

  @Post()
  @CheckAbility('create', 'Payment')
  @ApiCreatedResponse({ type: PaymentDto })
  create(@Body() dto: CreatePaymentDto, @CurrentUser() user: AuthUser) {
    return this.payments.create(dto, user);
  }

  @Get()
  @CheckAbility('read', 'Payment')
  @ApiOkResponse({ type: PaymentPageDto })
  list(@Query() q: ListPaymentsDto, @CurrentAbility() ability: AppAbility) {
    return this.payments.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Payment')
  @ApiOkResponse({ type: PaymentDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.payments.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Payment')
  @ApiOkResponse({ type: PaymentDto })
  attachProof(
    @Param('id') id: string,
    @Body() dto: UpdatePaymentDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.payments.attachProof(parseId(id), dto, ability);
  }
}
