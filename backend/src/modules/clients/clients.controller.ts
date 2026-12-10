import {
  ClientContactDto,
  ClientCreatedDto,
  ClientDetailDto,
  ClientDto,
  ClientPageDto,
} from '../../contracts/responses';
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
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { notFound, parseId } from '../../common/http/ids';
import { DbTx, PrismaService } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  CreateClientDto,
  CreateContactDto,
  ListClientsDto,
  UpdateClientDto,
  UpdateContactDto,
} from './clients.dto';
import { ClientsService } from './clients.service';
import { ClientStatus, clientMachine } from './clients.state';

/** Klien & kontak (FR-KL). Pencatatan audit dilakukan service. */
@ApiTags('clients')
@SkipAudit()
@Controller('clients')
export class ClientsController extends StateMachineController<
  ClientStatus,
  object
> {
  constructor(
    private readonly clients: ClientsService,
    protected readonly transitions: TransitionService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'clients',
    subject: 'Client',
    machine: clientMachine,
    load: async (id: bigint, tx: DbTx) => {
      const row = await tx.client.findFirst({ where: { id } });
      if (!row) return notFound('Klien');
      return {
        status: row.relationshipStatus as ClientStatus,
        ctx: {},
        record: row as unknown as Record<string, unknown>,
      };
    },
    persist: (id: bigint, to: ClientStatus, tx: DbTx) =>
      tx.client.update({ where: { id }, data: { relationshipStatus: to } }),
  };

  @Post()
  @CheckAbility('create', 'Client')
  @ApiCreatedResponse({ type: ClientCreatedDto })
  create(@Body() dto: CreateClientDto) {
    return this.clients.create(dto);
  }

  @Get()
  @CheckAbility('read', 'Client')
  @ApiOkResponse({ type: ClientPageDto })
  list(@Query() q: ListClientsDto, @CurrentAbility() ability: AppAbility) {
    return this.clients.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Client')
  @ApiOkResponse({ type: ClientDetailDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.clients.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Client')
  @ApiOkResponse({ type: ClientDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateClientDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.clients.update(parseId(id), dto, ability);
  }

  @Post(':id/contacts')
  @CheckAbility('update', 'Client')
  @ApiCreatedResponse({ type: ClientContactDto })
  addContact(
    @Param('id') id: string,
    @Body() dto: CreateContactDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.clients.addContact(parseId(id), dto, ability);
  }

  @Patch(':id/contacts/:contactId')
  @CheckAbility('update', 'Client')
  @ApiOkResponse({ type: ClientContactDto })
  updateContact(
    @Param('id') id: string,
    @Param('contactId') contactId: string,
    @Body() dto: UpdateContactDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.clients.updateContact(
      parseId(id),
      parseId(contactId),
      dto,
      ability,
    );
  }
}
