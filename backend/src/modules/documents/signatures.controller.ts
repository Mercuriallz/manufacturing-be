import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  DocumentSignatureDto,
  MySignatureDto,
  SignatureVerificationDto,
} from '../../contracts/responses';
import { SaveSignatureDto, SignDocumentDto } from './signatures.dto';
import { SignaturesService } from './signatures.service';

/** Tanda tangan elektronik internal pada dokumen PDF, dan gambar tanda tangan milik pengguna. */
@ApiTags('documents')
@SkipAudit()
@Controller()
export class SignaturesController {
  constructor(private readonly signatures: SignaturesService) {}

  @Get('signatures/me')
  @ApiOkResponse({ type: MySignatureDto })
  me(@CurrentUser() user: AuthUser) {
    return this.signatures.me(user);
  }

  @Put('signatures/me')
  @ApiOkResponse({ type: MySignatureDto })
  saveMine(@Body() dto: SaveSignatureDto, @CurrentUser() user: AuthUser) {
    return this.signatures.saveMine(dto, user);
  }

  @Get('documents/:id/signatures')
  @CheckAbility('read', 'Document')
  @ApiOkResponse({ type: DocumentSignatureDto, isArray: true })
  list(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.signatures.list(parseId(id), user, ability);
  }

  @Post('documents/:id/signatures')
  @CheckAbility('read', 'Document')
  @ApiCreatedResponse({ type: DocumentSignatureDto })
  sign(
    @Param('id') id: string,
    @Body() dto: SignDocumentDto,
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.signatures.sign(parseId(id), dto, user, ability);
  }

  /** Tujuan QR pada dokumen. Tanpa sesi; dibatasi laju agar token tidak bisa ditebak beramai-ramai. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('verify/signatures/:token')
  @ApiOkResponse({ type: SignatureVerificationDto })
  verify(@Param('token') token: string) {
    return this.signatures.verify(token);
  }
}
