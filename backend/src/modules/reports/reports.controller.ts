import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { ReportCatalogDto, ReportResultDto } from '../../contracts/responses';
import { ReportFilterDto, ReportPreviewDto } from './reports.dto';
import { ReportsService } from './reports.service';

const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Laporan dan ekspor (BRD §36 no. 12). Hak per laporan diperiksa di service; ekspor dicatat di riwayat aktivitas. */
@ApiTags('reports')
@SkipAudit()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @CheckAbility('read', 'Report')
  @ApiOkResponse({ type: ReportCatalogDto })
  catalog(@CurrentUser() user: AuthUser) {
    return this.reports.catalog(user);
  }

  @Get(':code')
  @CheckAbility('read', 'Report')
  @ApiOkResponse({ type: ReportResultDto })
  preview(
    @Param('code') code: string,
    @Query() q: ReportPreviewDto,
    @CurrentUser() user: AuthUser,
  ) {
    const { page, pageSize, ...filters } = q;
    return this.reports.preview(code, filters, { page, pageSize }, user);
  }

  @Get(':code/export')
  @CheckAbility('read', 'Report')
  @ApiProduces(XLSX)
  @ApiOkResponse({ description: 'Berkas Excel (.xlsx)' })
  async export(
    @Param('code') code: string,
    @Query() q: ReportFilterDto,
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { file, filename } = await this.reports.export(code, q, user);
    res.set({
      'Content-Type': XLSX,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }
}
