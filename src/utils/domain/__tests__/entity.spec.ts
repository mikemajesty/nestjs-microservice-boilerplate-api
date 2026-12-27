/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiUnprocessableEntityException } from '@/utils/exception'
import { Schema } from '@/utils/schema'

import { BaseEntity } from '../entity'

const CatSchema = Schema.object({
  id: Schema.string().optional(),
  name: Schema.string(),
  age: Schema.number().optional(),
  owner: Schema.object({ id: Schema.string(), name: Schema.string() }).optional(),
  createdAt: Schema.date().optional(),
  updatedAt: Schema.date().optional(),
  deletedAt: Schema.date().nullable().optional()
})

type Cat = {
  id?: string
  name: string
  age?: number
  owner?: { id: string; name: string }
  createdAt?: Date
  updatedAt?: Date
  deletedAt?: Date | null
}

class CatEntity extends BaseEntity<Cat>() {
  readonly name!: string
  readonly age?: number
  readonly owner?: Cat['owner']

  constructor(entity: Cat) {
    super(CatSchema)
    this.validate(entity)
  }
}

const past = new Date('2026-01-01T00:00:00.000Z')
const now = new Date('2026-12-25T00:00:00.000Z')

const createCat = (overrides: Partial<Cat> = {}) =>
  new CatEntity({ id: '1', name: 'Tom', createdAt: past, updatedAt: past, ...overrides })

describe(BaseEntity.name, () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('creation', () => {
    test('when no schema is provided, should throw', () => {
      class NoSchema extends BaseEntity<Cat>() {
        constructor() {
          super(undefined as never)
        }
      }

      expect(() => new NoSchema()).toThrow(ApiUnprocessableEntityException)
    })

    test('when the data is invalid, should throw', () => {
      expect(() => createCat({ name: 1 as never })).toThrow()
    })

    test('when there are no timestamps, should set them', () => {
      const cat = new CatEntity({ name: 'Tom' })

      expect(cat.createdAt).toEqual(now)
      expect(cat.updatedAt).toEqual(now)
    })

    test('when timestamps are provided, should keep them', () => {
      const cat = createCat()

      expect(cat.createdAt).toEqual(past)
      expect(cat.updatedAt).toEqual(past)
    })

    test('when timestamps are explicitly undefined, should still set them', () => {
      const cat = new CatEntity({ name: 'Tom', createdAt: undefined, updatedAt: undefined })

      expect(cat.createdAt).toEqual(now)
      expect(cat.updatedAt).toEqual(now)
    })

    test('when the data has _id, should use it as id', () => {
      const cat = new CatEntity({ _id: '9', name: 'Tom' } as never)

      expect(cat.id).toBe('9')
    })
  })

  describe('ensureID', () => {
    test('when there is no id, should generate one', () => {
      expect(new CatEntity({ name: 'Tom' }).ensureID().id).toEqual(expect.any(String))
    })

    test('when a generator is provided, should use it', () => {
      expect(new CatEntity({ name: 'Tom' }).ensureID(() => 'custom').id).toBe('custom')
    })

    test('when there is an id, should keep it', () => {
      expect(createCat().ensureID(() => 'other').id).toBe('1')
    })
  })

  describe('soft delete', () => {
    test('when created without deletedAt, should be active', () => {
      const cat = createCat()

      expect(cat.isActive()).toBe(true)
      expect(cat.isDeleted()).toBe(false)
    })

    test('when deactivated, should set deletedAt and updatedAt', () => {
      const cat = createCat().deactivate()

      expect(cat.isDeleted()).toBe(true)
      expect(cat.deletedAt).toEqual(now)
      expect(cat.updatedAt).toEqual(now)
    })

    test('when already deleted, should keep the original dates', () => {
      const cat = createCat({ deletedAt: past }).deactivate()

      expect(cat.deletedAt).toEqual(past)
      expect(cat.updatedAt).toEqual(past)
    })

    test('when activated, should clear deletedAt', () => {
      const cat = createCat({ deletedAt: past }).activate()

      expect(cat.deletedAt).toBeNull()
      expect(cat.updatedAt).toEqual(now)
    })

    test('when already active, should not touch', () => {
      expect(createCat().activate().updatedAt).toEqual(past)
    })
  })

  describe('set', () => {
    test('when the value is valid, should change it and touch', () => {
      const cat = createCat().set('name', 'Felix')

      expect(cat.name).toBe('Felix')
      expect(cat.updatedAt).toEqual(now)
    })

    test('when the value is invalid, should throw and keep the state', () => {
      const cat = createCat()

      expect(() => cat.set('name', 1 as never)).toThrow()
      expect(cat.name).toBe('Tom')
      expect(cat.updatedAt).toEqual(past)
    })
  })

  describe('merge', () => {
    test('when the partial is valid, should change only the given fields', () => {
      const cat = createCat({ age: 2 }).merge({ name: 'Felix' })

      expect(cat.name).toBe('Felix')
      expect(cat.age).toBe(2)
      expect(cat.updatedAt).toEqual(now)
    })

    test('when a value is undefined, should keep the current one', () => {
      expect(createCat().merge({ name: undefined }).name).toBe('Tom')
    })

    test('when the partial has protected fields, should ignore them', () => {
      const cat = createCat().merge({ id: '2', createdAt: now, deletedAt: now } as never)

      expect(cat.id).toBe('1')
      expect(cat.createdAt).toEqual(past)
      expect(cat.isActive()).toBe(true)
    })

    test('when the partial is invalid, should throw and keep the state', () => {
      const cat = createCat()

      expect(() => cat.merge({ age: 'x' as never })).toThrow()
      expect(cat.age).toBeUndefined()
      expect(cat.updatedAt).toEqual(past)
    })
  })

  describe('copies', () => {
    test('when converted to data, should return only the schema fields', () => {
      expect(createCat().toData()).toEqual({ id: '1', name: 'Tom', createdAt: past, updatedAt: past })
    })

    test('when cloned, should return another instance with the same data', () => {
      const cat = createCat()
      const clone = cat.clone()

      expect(clone).not.toBe(cat)
      expect(clone).toBeInstanceOf(CatEntity)
      expect(clone.toData()).toEqual(cat.toData())
    })
  })

  describe('events', () => {
    const event = { name: 'cat.created', payload: { id: '1' } }

    test('when an event is added, should register when it occurred', () => {
      const cat = createCat()

      cat.addEvent(event)

      expect(cat.getEvents()).toEqual([{ ...event, occurredAt: now }])
    })

    test('when the returned list is changed, should not change the entity', () => {
      const cat = createCat()
      cat.addEvent(event)

      cat.getEvents().pop()

      expect(cat.getEvents()).toHaveLength(1)
    })

    test('when released, should return the events and clear them', () => {
      const cat = createCat()
      cat.addEvent(event)

      expect(cat.releaseEvents()).toHaveLength(1)
      expect(cat.getEvents()).toEqual([])
    })

    test('when there are two entities, should keep their events apart', () => {
      const first = createCat()
      const second = createCat()

      first.addEvent(event)

      expect(second.getEvents()).toEqual([])
    })

    test('when cloned, should not copy the events', () => {
      const cat = createCat()
      cat.addEvent(event)

      expect(cat.clone().getEvents()).toEqual([])
      expect(cat.getEvents()).toHaveLength(1)
    })

    test('when converted to data, should not include the events', () => {
      const cat = createCat()
      cat.addEvent(event)

      expect(cat.toData()).not.toHaveProperty('events')
      expect(cat.toData()).not.toHaveProperty('_schema')
    })
  })
})
