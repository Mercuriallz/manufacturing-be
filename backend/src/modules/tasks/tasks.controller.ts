import {
  DelayReasonListDto,
  TaskDetailDto,
  TaskDto,
  TaskPageDto,
} from '../../contracts/responses';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import { DbTx } from '../../common/prisma/prisma.service';
import { StateMachineController } from '../../common/state-machine';
import { TransitionService } from '../../common/state-machine/transition.service';
import { ClockService } from '../../common/time/clock.service';
import {
  AssignTaskDto,
  CreateTaskDto,
  ListTasksDto,
  SetDelayReasonDto,
  UpdateTaskDto,
} from './tasks.dto';
import { DeadlineEngine } from '../deadlines/deadline-engine.service';
import { TasksService } from './tasks.service';
import { TaskCtx, TaskStatus, taskMachine } from './tasks.state';

/** Task & bukti wajib (FR-TK-01/02, BR-01). Pencatatan audit dilakukan service. */
@ApiTags('tasks')
@SkipAudit()
@Controller('tasks')
export class TasksController extends StateMachineController<
  TaskStatus,
  TaskCtx
> {
  constructor(
    private readonly tasks: TasksService,
    protected readonly transitions: TransitionService,
    private readonly clock: ClockService,
    private readonly deadlines: DeadlineEngine,
  ) {
    super();
  }

  protected readonly target = {
    entityType: 'tasks',
    subject: 'Task',
    machine: taskMachine,
    load: (id: bigint, tx: DbTx) => this.tasks.loadForTransition(id, tx),
    persist: async (id: bigint, to: TaskStatus, tx: DbTx) => {
      const task = await tx.task.update({
        where: { id },
        data: {
          status: to,
          // `completed_at` hanya terisi lewat transisi ke selesai
          ...(to === 'selesai' && { completedAt: this.clock.now() }),
          // kembali dikerjakan: penyebab tertunda sebelumnya dilepas (riwayatnya tetap di activity log)
          ...(to === 'proses' && { delayReasonId: null, delayNote: null }),
        },
      });
      // task selesai (bukti sudah lolos guard) memenuhi deadline-nya
      if (to === 'selesai' && task.deadlineId)
        await this.deadlines.fulfilIfOpen(tx, task.deadlineId);
      return task;
    },
  };

  @Post()
  @CheckAbility('create', 'Task')
  @ApiCreatedResponse({ type: TaskDto })
  create(
    @Body() dto: CreateTaskDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.tasks.create(dto, ability, user.id);
  }

  @Get()
  @CheckAbility('read', 'Task')
  @ApiOkResponse({ type: TaskPageDto })
  list(@Query() q: ListTasksDto, @CurrentAbility() ability: AppAbility) {
    return this.tasks.list(q, ability);
  }

  @Get(':id')
  @CheckAbility('read', 'Task')
  @ApiOkResponse({ type: TaskDetailDto })
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.tasks.get(parseId(id), ability);
  }

  @Patch(':id')
  @CheckAbility('update', 'Task')
  @ApiOkResponse({ type: TaskDto })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.tasks.update(parseId(id), dto, ability);
  }

  @Put(':id/delay-reason')
  @CheckAbility('update', 'Task')
  @ApiOkResponse({ type: TaskDto })
  setDelayReason(
    @Param('id') id: string,
    @Body() dto: SetDelayReasonDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.tasks.setDelayReason(parseId(id), dto, ability);
  }

  @Post(':id/assign')
  @CheckAbility('delegate', 'Task')
  @ApiCreatedResponse({ type: TaskDto })
  assign(
    @Param('id') id: string,
    @Body() dto: AssignTaskDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.tasks.assign(parseId(id), dto, ability, user.id);
  }
}

/** Kategori penyebab keterlambatan (BRD §23): dibaca siapa pun yang boleh melihat task. */
@ApiTags('tasks')
@Controller('delay-reasons')
export class DelayReasonsController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @CheckAbility('read', 'Task')
  @ApiOkResponse({ type: DelayReasonListDto })
  list() {
    return this.tasks.listDelayReasons().then((rows) => ({ data: rows }));
  }
}
