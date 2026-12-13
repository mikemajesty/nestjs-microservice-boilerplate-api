/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/core/entity.md
 */
import { BaseEntity } from '@/utils/domain'
import type { MetadataDomainException } from '@/utils/exception'
import { ApiNotFoundException } from '@/utils/exception'
import type { InferSchema } from '@/utils/schema'
import { Schema } from '@/utils/schema'

const ID = Schema.uuid()
const Name = Schema.string().trim().min(1).max(200)
const Breed = Schema.string().trim().min(1).max(200)
const Age = Schema.int().min(0).max(30)
const CreatedAt = Schema.date().optional()
const UpdatedAt = Schema.date().optional()
const DeletedAt = Schema.date().nullish()

export const CatEntitySchema = Schema.object({
  id: ID,
  name: Name,
  breed: Breed,
  age: Age,
  createdAt: CreatedAt,
  updatedAt: UpdatedAt,
  deletedAt: DeletedAt
})

type Cat = InferSchema<typeof CatEntitySchema>

export class CatEntity extends BaseEntity<CatEntity>() {
  readonly name!: Cat['name']

  readonly breed!: Cat['breed']

  readonly age!: Cat['age']

  constructor(entity: Cat) {
    super(CatEntitySchema)
    this.validate(entity)
    this.ensureID()
  }
}

export class CatNotFoundException extends ApiNotFoundException {
  static readonly code = 'CAT_NOT_FOUND' as const
  constructor(readonly metadata?: MetadataDomainException) {
    super({
      message: `Cat not found`,
      metadata: { ...metadata, code: CatNotFoundException.code }
    })
  }
}
