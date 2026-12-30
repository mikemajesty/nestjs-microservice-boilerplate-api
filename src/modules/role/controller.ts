/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/controller.md
 */
import { Controller, Delete, Get, HttpCode, Post, Put, Req, Version } from '@nestjs/common'

import { RoleAddPermissionInput, RoleAddPermissionOutput } from '@/core/role/use-cases/role-add-permission'
import { RoleCreateInput, RoleCreateOutput } from '@/core/role/use-cases/role-create'
import { RoleDeleteInput, RoleDeleteOutput } from '@/core/role/use-cases/role-delete'
import { RoleGetByIdInput, RoleGetByIdOutput } from '@/core/role/use-cases/role-get-by-id'
import { RoleListInput, RoleListOutput } from '@/core/role/use-cases/role-list'
import { RoleUpdateInput, RoleUpdateOutput } from '@/core/role/use-cases/role-update'
import { Permission } from '@/utils/decorators'
import { ApiRequest } from '@/utils/request'
import { SearchHttpSchema } from '@/utils/search'
import { SortHttpSchema } from '@/utils/sort'

import {
  IRoleAddPermission,
  IRoleCreate,
  IRoleDelete,
  IRoleDeletePermission,
  IRoleGetById,
  IRoleList,
  IRoleUpdate
} from './interfaces'

@Controller('roles')
export class RoleController {
  constructor(
    private readonly createUsecase: IRoleCreate,
    private readonly updateUsecase: IRoleUpdate,
    private readonly getByIdUsecase: IRoleGetById,
    private readonly listUsecase: IRoleList,
    private readonly deleteUsecase: IRoleDelete,
    private readonly addPermissionUsecase: IRoleAddPermission,
    private readonly deletePermissionUsecase: IRoleDeletePermission
  ) {}

  @Post()
  @Version('1')
  @Permission('role:create')
  @HttpCode(201)
  async create(@Req() { body }: ApiRequest): Promise<RoleCreateOutput> {
    return await this.createUsecase.execute(body as RoleCreateInput)
  }

  @Put(':id')
  @Version('1')
  @Permission('role:update')
  async update(@Req() { body, params }: ApiRequest): Promise<RoleUpdateOutput> {
    return await this.updateUsecase.execute(body as RoleUpdateInput, { id: String(params.id) })
  }

  @Get(':id')
  @Version('1')
  @Permission('role:getbyid')
  async getById(@Req() { params }: ApiRequest): Promise<RoleGetByIdOutput> {
    return await this.getByIdUsecase.execute(params as RoleGetByIdInput)
  }

  @Get()
  @Version('1')
  @Permission('role:list')
  async list(@Req() { query }: ApiRequest): Promise<RoleListOutput> {
    const input: RoleListInput = {
      sort: SortHttpSchema.parse(query.sort),
      search: SearchHttpSchema.parse(query.search),
      limit: Number(query.limit),
      page: Number(query.page)
    }

    return await this.listUsecase.execute(input)
  }

  @Delete(':id')
  @Version('1')
  @Permission('role:delete')
  async delete(@Req() { params }: ApiRequest): Promise<RoleDeleteOutput> {
    return await this.deleteUsecase.execute(params as RoleDeleteInput)
  }

  @Put('/add-permissions/:id')
  @Version('1')
  @Permission('role:addpermission')
  async addPermissions(@Req() { body, params }: ApiRequest): Promise<RoleAddPermissionOutput> {
    return await this.addPermissionUsecase.execute(body as RoleAddPermissionInput, { id: String(params.id) })
  }

  @Put('/remove-permissions/:id')
  @HttpCode(200)
  @Version('1')
  @Permission('role:deletepermission')
  async removePermissions(@Req() { body, params }: ApiRequest): Promise<RoleAddPermissionOutput> {
    return await this.deletePermissionUsecase.execute(body as RoleAddPermissionInput, { id: String(params.id) })
  }
}
