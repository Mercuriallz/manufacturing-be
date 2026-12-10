import {
  Body,
  Controller,
  Delete,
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
import { parseId } from '../../common/http/ids';
import {
  CreateHolidayDto,
  ListHolidaysDto,
  UpdateHolidayDto,
} from './holidays.dto';
import { HolidaysService } from './holidays.service';

@ApiTags('holidays')
@SkipAudit()
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @CheckAbility('read', 'Holiday')
  list(@Query() q: ListHolidaysDto) {
    return this.holidays.list(q);
  }

  @Post()
  @CheckAbility('create', 'Holiday')
  create(@Body() dto: CreateHolidayDto, @CurrentAbility() ability: AppAbility) {
    return this.holidays.create(dto, ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Holiday')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateHolidayDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.holidays.update(parseId(id), dto, ability);
  }

  @Delete(':id')
  @CheckAbility('update', 'Holiday')
  remove(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.holidays.remove(parseId(id), ability);
  }
}
