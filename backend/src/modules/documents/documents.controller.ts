import {
  DocumentDetailDto,
  DocumentPageDto,
  UploadUrlResponseDto,
} from '../../contracts/responses';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Redirect,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import {
  CreateDocumentDto,
  CreateLinkDto,
  CreateVersionDto,
  ListDocumentsDto,
  UploadUrlDto,
} from './documents.dto';
import { DocumentsService } from './documents.service';

const id = (raw: string) => (/^\d+$/.test(raw) ? BigInt(raw) : -1n);

/** Dokumen: unggah dua langkah, versi, tautan entitas, unduh via presigned URL (BE spec §12). Pencatatan audit dilakukan service. */
@ApiTags('documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('upload-url')
  @HttpCode(200)
  @SkipAudit()
  @CheckAbility('create', 'Document')
  @ApiOkResponse({ type: UploadUrlResponseDto })
  uploadUrl(@Body() dto: UploadUrlDto, @CurrentUser() user: AuthUser) {
    return this.documents.createUploadUrl(dto, user);
  }

  @Post()
  @CheckAbility('create', 'Document')
  @ApiCreatedResponse({ type: DocumentDetailDto })
  create(@Body() dto: CreateDocumentDto, @CurrentUser() user: AuthUser) {
    return this.documents.create(dto, user);
  }

  @Get()
  @CheckAbility('read', 'Document')
  @ApiOkResponse({ type: DocumentPageDto })
  list(
    @Query() q: ListDocumentsDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.documents.list(q, user, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Document')
  @ApiOkResponse({ type: DocumentDetailDto })
  get(
    @Param('id') docId: string,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.documents.get(id(docId), user, ability);
  }

  @Post(':id/versions')
  @CheckAbility('update', 'Document')
  addVersion(
    @Param('id') docId: string,
    @Body() dto: CreateVersionDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.documents.addVersion(id(docId), dto, user, ability);
  }

  @Post(':id/links')
  @CheckAbility('update', 'Document')
  addLink(
    @Param('id') docId: string,
    @Body() dto: CreateLinkDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.documents.addLink(id(docId), dto, user, ability);
  }

  @Get(':id/versions/:v/download')
  @ApiQuery({
    name: 'inline',
    required: false,
    description: '1 = tampilkan di browser (PDF/gambar); selain itu diunduh',
  })
  @Redirect()
  @CheckAbility('read', 'Document')
  async download(
    @Param('id') docId: string,
    @Param('v', ParseIntPipe) v: number,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
    @Query('inline') inline?: string,
  ) {
    return {
      url: await this.documents.download(
        id(docId),
        v,
        user,
        ability,
        inline === '1' || inline === 'true',
      ),
      statusCode: 302,
    };
  }
}
