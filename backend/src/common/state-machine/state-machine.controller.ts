import {
  AvailableTransitionsDto,
  TransitionResultDto,
} from '../../contracts/responses';
import { ApiOkResponse } from '@nestjs/swagger';
import { Body, Get, HttpCode, Param, Post } from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import type { TransitionService, TransitionTarget } from './transition.service';

export const transitionSchema = z.object({
  action: z.string().min(1).max(64),
  note: z.string().max(2000).optional(),
});
export class TransitionDto extends createZodDto(transitionSchema) {}

const parseId = (raw: string) => (/^\d+$/.test(raw) ? BigInt(raw) : -1n);

/**
 * Basis controller untuk entitas berstatus (BE spec §6.1). Subclass memakai `@Controller('purchase-orders')`
 * dan menyediakan `transitions` + `target`; rute berikut ikut otomatis:
 *   GET  /<resource>/:id/available-transitions
 *   POST /<resource>/:id/transitions   { action, note? }
 * Izin per aksi ditentukan oleh `permission` pada definisi mesin, bukan @CheckAbility.
 * Tidak ada DTO yang menerima `status` mentah (aturan emas #2).
 */
export abstract class StateMachineController<S extends string, C> {
  protected abstract readonly transitions: TransitionService;
  protected abstract readonly target: TransitionTarget<S, C>;

  @Get(':id/available-transitions')
  @ApiOkResponse({ type: AvailableTransitionsDto })
  availableTransitions(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.transitions.available(this.target, parseId(id), user);
  }

  @Post(':id/transitions')
  @HttpCode(200)
  @ApiOkResponse({ type: TransitionResultDto })
  transition(
    @Param('id') id: string,
    @Body() dto: TransitionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.transitions.execute(
      this.target,
      parseId(id),
      dto.action,
      dto.note,
      user,
    );
  }
}
