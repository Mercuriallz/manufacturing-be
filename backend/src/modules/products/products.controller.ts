import {
  PackagingImageUrlDto,
  PackagingOptionDto,
  ProductDto,
  ProductPageDto,
  SampleIterationDto,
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
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import {
  CreateProductDto,
  ListPackagingOptionsDto,
  ListProductsDto,
  SampleResponseDto,
  UpdateProductDto,
} from './products.dto';
import { ProductsService } from './products.service';
import { ProductCtx, SampleStatus, productMachine } from './products.state';

/** Produk & status sampel (FR-PR-01). Pencatatan audit dilakukan service. */
@ApiTags('products')
@SkipAudit()
@Controller('products')
export class ProductsController extends StateMachineController<
  SampleStatus,
  ProductCtx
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
    load: (id: bigint, tx: DbTx) => this.products.loadForTransition(id, tx),
    persist: async (
      id: bigint,
      to: SampleStatus,
      tx: DbTx,
      input: { action: string; user: AuthUser },
    ) => {
      await this.products.onTransition(tx, id, input.action, input.user);
      return tx.product.update({ where: { id }, data: { sampleStatus: to } });
    },
  };

  @Post()
  @CheckAbility('create', 'Product')
  @ApiCreatedResponse({ type: ProductDto })
  create(@Body() dto: CreateProductDto, @CurrentAbility() ability: AppAbility) {
    return this.products.create(dto, ability);
  }

  @Get()
  @CheckAbility('read', 'Product')
  @ApiOkResponse({ type: ProductPageDto })
  list(@Query() q: ListProductsDto, @CurrentAbility() ability: AppAbility) {
    return this.products.list(q, ability);
  }

  /** Pilihan kemasan untuk CS (gambar diunggah Ops di master kemasan). Didaftarkan sebelum `:id` agar tidak tertangkap rute itu. */
  @Get('packaging-options')
  @CheckAbility('read', 'Product')
  @ApiOkResponse({ type: PackagingOptionDto, isArray: true })
  packagingOptions(@Query() q: ListPackagingOptionsDto) {
    return this.products.packagingOptions(q);
  }

  @Get('packaging-options/:itemId/image')
  @CheckAbility('read', 'Product')
  @ApiOkResponse({ type: PackagingImageUrlDto })
  packagingImage(
    @Param('itemId') itemId: string,
    @Query() q: ListPackagingOptionsDto,
  ) {
    return this.products.packagingImageUrl(
      parseId(itemId),
      q.clientId ? BigInt(q.clientId) : undefined,
    );
  }

  @Get(':id')
  @CheckAbility('read', 'Product')
  @ApiOkResponse({ type: ProductDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.products.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Product')
  @ApiOkResponse({ type: ProductDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.products.update(parseId(id), dto, ability);
  }

  @Get(':id/samples')
  @CheckAbility('read', 'Product')
  @ApiOkResponse({ type: SampleIterationDto, isArray: true })
  samples(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.products.listSamples(parseId(id), ability);
  }

  @Post(':id/samples/response')
  @CheckAbility('update', 'Product')
  @ApiCreatedResponse({ type: SampleIterationDto })
  sampleResponse(
    @Param('id') id: string,
    @Body() dto: SampleResponseDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.products.recordResponse(parseId(id), dto, ability);
  }
}
