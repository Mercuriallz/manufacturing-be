import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { notFound, parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  CreateProductDto,
  ListProductsDto,
  UpdateProductDto,
} from './products.dto';
import { ProductsService } from './products.service';
import { SampleStatus, productMachine } from './products.state';

/** Produk & status sampel (FR-PR-01). Pencatatan audit dilakukan service. */
@ApiTags('products')
@SkipAudit()
@Controller('products')
export class ProductsController extends StateMachineController<
  SampleStatus,
  object
> {
  constructor(
    private readonly products: ProductsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'products',
    subject: 'Product',
    machine: productMachine,
    load: async (id: bigint, tx: DbTx) => {
      const row = await tx.product.findFirst({ where: { id } });
      if (!row) return notFound('Produk');
      return {
        status: row.sampleStatus as SampleStatus,
        ctx: {},
        record: row as unknown as Record<string, unknown>,
      };
    },
    persist: (id: bigint, to: SampleStatus, tx: DbTx) =>
      tx.product.update({ where: { id }, data: { sampleStatus: to } }),
  };

  @Post()
  @CheckAbility('create', 'Product')
  create(@Body() dto: CreateProductDto, @CurrentAbility() ability: AppAbility) {
    return this.products.create(dto, ability);
  }

  @Get()
  @CheckAbility('read', 'Product')
  list(@Query() q: ListProductsDto, @CurrentAbility() ability: AppAbility) {
    return this.products.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Product')
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.products.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Product')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.products.update(parseId(id), dto, ability);
  }
}
