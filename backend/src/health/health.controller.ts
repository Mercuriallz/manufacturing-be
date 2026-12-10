import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth/public.decorator';

@Public()
@ApiTags('health')
@Controller('health')
export class HealthController {
  /** Liveness. Pemeriksaan DB/Redis ditambahkan setelah PrismaService (L4). */
  @Get()
  @ApiOkResponse({ description: 'Proses API hidup' })
  check() {
    return { status: 'ok', uptime: Math.round(process.uptime()) };
  }
}
