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
  AddProjectProductDto,
  CreateProjectDto,
  ListProjectsDto,
  UpdateProjectDto,
} from './projects.dto';
import { ProjectsService } from './projects.service';
import { IntakeStatus, projectIntakeMachine } from './projects.state';

/** Proyek / kerja sama (FR-PJ-01). Pencatatan audit dilakukan service. */
@ApiTags('projects')
@SkipAudit()
@Controller('projects')
export class ProjectsController extends StateMachineController<
  IntakeStatus,
  object
> {
  constructor(
    private readonly projects: ProjectsService,
    protected readonly transitions: TransitionService,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'projects',
    subject: 'Project',
    machine: projectIntakeMachine,
    load: async (id: bigint, tx: DbTx) => {
      const row = await tx.project.findFirst({ where: { id } });
      if (!row) return notFound('Proyek');
      return {
        status: row.intakeStatus as IntakeStatus,
        ctx: {},
        record: row as unknown as Record<string, unknown>,
      };
    },
    persist: (id: bigint, to: IntakeStatus, tx: DbTx) =>
      tx.project.update({ where: { id }, data: { intakeStatus: to } }),
  };

  @Post()
  @CheckAbility('create', 'Project')
  create(@Body() dto: CreateProjectDto, @CurrentAbility() ability: AppAbility) {
    return this.projects.create(dto, ability);
  }

  @Get()
  @CheckAbility('read', 'Project')
  list(@Query() q: ListProjectsDto, @CurrentAbility() ability: AppAbility) {
    return this.projects.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Project')
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.projects.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Project')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProjectDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.projects.update(parseId(id), dto, ability);
  }

  @Post(':id/products')
  @CheckAbility('update', 'Project')
  addProduct(
    @Param('id') id: string,
    @Body() dto: AddProjectProductDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.projects.addProduct(parseId(id), dto, ability);
  }
}
