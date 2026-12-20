/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/entity.md
 */
import 'reflect-metadata'

import { DateUtils } from '../date'
import { ApiUnprocessableEntityException } from '../exception'
import type {
  CreatedAtEntitySchema,
  DeletedAtEntitySchema,
  InferSchema,
  UpdatedAtEntitySchema} from '../schema';
import {
  type BaseZodType} from '../schema'
import type { EntityKeys, EntityProperties, MakePartial } from '../types'
import { UUIDUtils } from '../uuid'

const normalizeID = (entity: { _id?: string; id?: string }) => {
  Object.assign(entity, { id: [entity?.id, entity?._id, null].find(Boolean) })
  return entity
}

export const BaseEntity = <T>() => {
  const eventsMap = new WeakMap<object, DomainEvent<unknown>[]>()
  abstract class Entity implements IEntity, IDomainEventPublisher {
    protected constructor(readonly _schema: BaseZodType) {
      if (!_schema) {
        throw new ApiUnprocessableEntityException({
          message: `${this.constructor.name} required a schema`,
          metadata: { code: 'ENTITY_SCHEMA_REQUIRED' }
        })
      }
      this.ensureTimestamps()
      this.clearEvents()
    }

    readonly id!: IEntity['id']
    readonly createdAt?: IEntity['createdAt']
    readonly updatedAt?: IEntity['updatedAt']
    readonly deletedAt?: IEntity['deletedAt']

    static nameOf<D = keyof T>(name: Exclude<keyof T, symbol>): D {
      return name as D
    }

    isActive(): boolean {
      return [null, undefined].every((d) => d !== this.deletedAt)
    }

    isDeleted(): boolean {
      return [null, undefined].some((d) => d === this.deletedAt)
    }

    deactivate(): this {
      Object.assign(this, { deletedAt: DateUtils.currentDate() })
      this.touch()
      return this
    }

    activate(): this {
      Object.assign(this, { deletedAt: null })
      this.touch()
      return this
    }

    validate<EntityInput>(entity: EntityInput): EntityInput {
      normalizeID(entity as IEntity)
      const parsed = this._schema.parse(entity) as EntityInput
      Object.assign(this, parsed)
      return parsed
    }

    /**
     * Sets `id` when it is empty, using `generate` (UUID v4 by default).
     * @example this.ensureID(UUIDUtils.v7)
     * @example this.ensureID(() => UUIDUtils.v5(this.email, USER_NAMESPACE)) // call after validate()
     */
    ensureID(generate: () => string = UUIDUtils.v4): this {
      if (!this.id) {
        Object.assign(this, { id: generate() })
      }

      return this
    }

    toData(): T {
      return this._schema.safeParse({ ...this, _schema: undefined }).data as T
    }

    clone(): this {
      const obj = this.toData()
      const Constructor = this.constructor as new (entity: T) => this
      return new Constructor(obj as T)
    }

    merge(partial: MakePartial<T>): this {
      const current = this.toData()
      const merged = { ...current, ...partial }
      this.validate(merged)
      this.touch()
      return this
    }

    ensureTimestamps(): void {
      const now = DateUtils.currentDate()
      if (this.createdAt === undefined) Object.assign(this, { createdAt: now })
      if (this.updatedAt === undefined) Object.assign(this, { updatedAt: now })
    }

    touch(): void {
      Object.assign(this, { updatedAt: DateUtils.currentDate() })
    }

    set<K extends keyof EntityKeys<T>>(key: K, value: EntityKeys<T>[K] | undefined | null): this {
      const parsed = this._schema.parse({
        ...this.toData(),
        [key]: value
      }) as T

      Object.assign(this, { [key]: parsed[key] })

      this.touch()

      return this
    }

    setInChildEntity<
      K extends keyof EntityProperties<T>,
      E extends EntityProperties<T>[K] & IEntity,
      P extends keyof EntityKeys<E> = keyof EntityKeys<E>
    >(key: K, property: P, value: EntityKeys<E>[P] | undefined | null): this {
      const current = this[key] as E

      const merged = {
        ...current,
        [property]: value
      }

      const parsed = this._schema.parse({
        ...this.toData(),
        [key]: merged
      }) as T

      Object.assign(current, parsed[key])

      this.touch()

      return this
    }

    addEvent<R>(event: AddEventInput<R>): void {
      const domainEvent: DomainEvent<R> = {
        ...event,
        occurredAt: DateUtils.currentDate()
      }
      eventsMap.get(this)!.push(domainEvent)
    }

    getEvents<R>(): DomainEvent<R>[] {
      return [...(eventsMap.get(this) as DomainEvent<R>[])]
    }

    releaseEvents<R>(): DomainEvent<R>[] {
      const events = this.getEvents<R>()
      this.clearEvents()
      return events
    }

    clearEvents(): void {
      eventsMap.set(this, [])
    }
  }
  return Entity
}

export interface IEntity {
  readonly id: string
  readonly createdAt?: InferSchema<typeof CreatedAtEntitySchema>
  readonly updatedAt?: InferSchema<typeof UpdatedAtEntitySchema>
  readonly deletedAt?: InferSchema<typeof DeletedAtEntitySchema>
  toData(): unknown
}

export interface IDomainEventPublisher {
  addEvent<T>(event: AddEventInput<T>): void
  getEvents<T>(): DomainEvent<T>[]
  releaseEvents<T>(): DomainEvent<T>[]
  clearEvents(): void
}

export type DomainEvent<T> = {
  name: string
  payload: T
  occurredAt: Date
}

type AddEventInput<T> = Omit<DomainEvent<T>, 'occurredAt'>
