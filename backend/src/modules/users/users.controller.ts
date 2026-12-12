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
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  RoleWithPermissionsDto,
  SetPermissionsResultDto,
  UserDirectoryListDto,
} from '../../contracts/responses';
import { SkipAudit } from '../../common/audit/audit.decorators';
import type { AuthUser } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AppAbility } from '../../common/authz/ability.factory';
import { CheckAbility } from '../../common/authz/check-ability.decorator';
import { CurrentAbility } from '../../common/authz/current-ability.decorator';
import { parseId } from '../../common/http/ids';
import {
  CreateUserDto,
  ListUsersDto,
  SetPermissionsDto,
  SetUserRolesDto,
  UpdateUserDto,
} from './users.dto';
import { UsersService } from './users.service';

/** Pengguna, peran, dan izin (FR-UA-02/03/04). Pencatatan audit dilakukan service. */
@ApiTags('users')
@SkipAudit()
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  @CheckAbility('read', 'User')
  list(@Query() q: ListUsersDto, @CurrentAbility() ability: AppAbility) {
    return this.users.list(q, ability);
  }

  /**
   * Direktori nama untuk memilih PIC (proyek, tugas): id, nama, dan kode peran akun aktif. Tanpa email/telepon.
   * Hanya memberi pilihan di UI; siapa boleh menunjuk siapa tetap diperiksa di endpoint yang menerima PIC.
   */
  @Get('users/directory')
  @CheckAbility('read', 'Task')
  @ApiQuery({ name: 'role', required: false })
  @ApiOkResponse({ type: UserDirectoryListDto })
  directory(@Query('role') role?: string) {
    return this.users.directory(role);
  }

  @Get('users/:id')
  @CheckAbility('read', 'User')
  get(@Param('id') id: string, @CurrentAbility() ability: AppAbility) {
    return this.users.get(parseId(id), ability);
  }

  @Post('users')
  @CheckAbility('create', 'User')
  create(@Body() dto: CreateUserDto, @CurrentAbility() ability: AppAbility) {
    return this.users.create(dto, ability);
  }

  @Patch('users/:id')
  @CheckAbility('update', 'User')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.users.update(parseId(id), dto, ability, user);
  }

  @Put('users/:id/roles')
  @CheckAbility('update', 'UserRole')
  setRoles(
    @Param('id') id: string,
    @Body() dto: SetUserRolesDto,
    @CurrentAbility() ability: AppAbility,
    @CurrentUser() user: AuthUser,
  ) {
    return this.users.setRoles(parseId(id), dto.roleCodes, ability, user);
  }

  @Get('roles')
  @CheckAbility('read', 'Role')
  @ApiOkResponse({ type: [RoleWithPermissionsDto] })
  roles(@CurrentAbility() ability: AppAbility) {
    return this.users.listRoles(ability);
  }

  @Put('roles/:id/permissions')
  @CheckAbility('update', 'RolePermission')
  @ApiOkResponse({ type: SetPermissionsResultDto })
  setPermissions(
    @Param('id') id: string,
    @Body() dto: SetPermissionsDto,
    @CurrentAbility() ability: AppAbility,
  ) {
    return this.users.setPermissions(parseId(id), dto.permissions, ability);
  }
}
