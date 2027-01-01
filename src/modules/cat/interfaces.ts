/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/modules/adapter.md
 */
import type { CatCreateInput, CatCreateOutput } from '@/core/cat/use-cases/cat-create'
import type { CatDeleteInput, CatDeleteOutput } from '@/core/cat/use-cases/cat-delete'
import type { CatGetByIdInput, CatGetByIdOutput } from '@/core/cat/use-cases/cat-get-by-id'
import type { CatListInput, CatListOutput } from '@/core/cat/use-cases/cat-list'
import type { CatUpdateInput, CatUpdateOutput, CatUpdateParamsInput } from '@/core/cat/use-cases/cat-update'
import type { IUsecase } from '@/utils/domain/usecase'

export abstract class ICatCreate implements IUsecase {
  abstract execute(input: CatCreateInput): Promise<CatCreateOutput>
}

export abstract class ICatUpdate implements IUsecase {
  abstract execute(input: CatUpdateInput, params: CatUpdateParamsInput): Promise<CatUpdateOutput>
}

export abstract class ICatGetById implements IUsecase {
  abstract execute(input: CatGetByIdInput): Promise<CatGetByIdOutput>
}

export abstract class ICatList implements IUsecase {
  abstract execute(input: CatListInput): Promise<CatListOutput>
}

export abstract class ICatDelete implements IUsecase {
  abstract execute(input: CatDeleteInput): Promise<CatDeleteOutput>
}
