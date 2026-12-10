import {
  ProjectDetailDto,
  ProjectCreatedDto,
  ProjectDto,
  ProjectPageDto,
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
  AddProjectProductDto,
  CreateProjectDto,
  ListProjectsDto,
  UpdateProjectDto,
} from './projects.dto';
import { ProjectsService } from './projects.service';
import {
  IntakeStatus,
  ProjectCtx,
  projectIntakeMachine,
} from './projects.state';

/** Proyek / kerja sama (FR-PJ-01). Pencatatan audit dilakukan service. */
@ApiTags('projects')
@SkipAudit()
@Controller('projects')
export class ProjectsController extends StateMachineController<
  IntakeStatus,
  ProjectCtx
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
    load: (id: bigint, tx: DbTx) => this.projects.loadForTransition(id, tx),
    persist: async (
      id: bigint,
      to: IntakeStatus,
      tx: DbTx,
      input: { action: string; user: AuthUser },
    ) => {
      if (to === 'siap')
        await this.projects.createFollowUpTasks(tx, id, input.user);
      return tx.project.update({ where: { id }, data: { intakeStatus: to } });
    },
  };

  @Post()
  @CheckAbility('create', 'Project')
  @ApiCreatedResponse({ type: ProjectCreatedDto })
  create(@Body() dto: CreateProjectDto, @CurrentAbility() ability: AppAbility) {
    return this.projects.create(dto, ability);
  }

  @Get()
  @CheckAbility('read', 'Project')
  @ApiOkResponse({ type: ProjectPageDto })
  list(@Query() q: ListProjectsDto, @CurrentAbility() ability: AppAbility) {
    return this.projects.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Project')
  @ApiOkResponse({ type: ProjectDetailDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.projects.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Project')
  @ApiOkResponse({ type: ProjectDto })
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
