/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiUnprocessableEntityException } from '@/utils/exception'
import { Schema } from '@/utils/schema'

import { BaseValueObject } from '../value-object'

const AddressSchema = Schema.object({
  street: Schema.string().trim(),
  complement: Schema.string().optional(),
  since: Schema.date().optional(),
  geo: Schema.object({ city: Schema.string(), zip: Schema.string().optional() }).optional(),
  tags: Schema.array(Schema.string()).optional()
})

type AddressProps = {
  street: string
  complement?: string
  since?: Date
  geo?: { city: string; zip?: string }
  tags?: string[]
}

class Address extends BaseValueObject<AddressProps>(AddressSchema) {
  declare readonly street: string
  declare readonly complement?: string

  constructor(value: AddressProps) {
    super(value)
  }
}

class OtherAddress extends BaseValueObject<AddressProps>(AddressSchema) {
  constructor(value: AddressProps) {
    super(value)
  }
}

describe(BaseValueObject.name, () => {
  describe('creation', () => {
    test('when no schema is provided, should throw', () => {
      class NoSchema extends BaseValueObject<AddressProps>(undefined as never) {
        constructor() {
          super({ street: 'A' })
        }
      }

      expect(() => new NoSchema()).toThrow(ApiUnprocessableEntityException)
    })

    test('when the value is invalid, should throw', () => {
      expect(() => new Address({ street: 1 as never })).toThrow()
    })

    test('when the value is valid, should assign the parsed fields', () => {
      expect(new Address({ street: '  A  ' }).street).toBe('A')
    })

    test('when the value has unknown fields, should remove them', () => {
      const address = new Address({ street: 'A', unknown: true } as never)

      expect(address).not.toHaveProperty('unknown')
    })
  })

  describe('immutability', () => {
    test('when created, should be frozen', () => {
      expect(Object.isFrozen(new Address({ street: 'A' }))).toBe(true)
    })

    test('when a field is changed, should throw', () => {
      const address = new Address({ street: 'A' })

      expect(() => Object.assign(address, { street: 'B' })).toThrow(TypeError)
      expect(address.street).toBe('A')
    })

    test('when created, should not freeze or mutate the input', () => {
      const input = { street: '  A  ' }

      new Address(input)

      expect(input).toEqual({ street: '  A  ' })
      expect(Object.isFrozen(input)).toBe(false)
    })

    test('when freeze is called again, should not throw', () => {
      expect(() => new Address({ street: 'A' }).freeze()).not.toThrow()
    })
  })

  describe('toData', () => {
    test('when called, should return a plain object with the values', () => {
      const data = new Address({ street: 'A', tags: ['home'] }).toData()

      expect(data).toEqual({ street: 'A', tags: ['home'] })
      expect(data).not.toBeInstanceOf(Address)
    })

    test('when the returned data is changed, should not change the value object', () => {
      const address = new Address({ street: 'A', geo: { city: 'X' } })

      address.toData().geo!.city = 'Y'

      expect(address.toData().geo).toEqual({ city: 'X' })
    })
  })

  describe('equals', () => {
    const value: AddressProps = { street: 'A', since: new Date('2026-01-01'), geo: { city: 'X' }, tags: ['a'] }

    test('when the values are the same, should return true', () => {
      expect(new Address(value).equals(new Address(value))).toBe(true)
    })

    test.each([
      { street: 'B' },
      { since: new Date('2026-01-02') },
      { geo: { city: 'Y' } },
      { tags: ['b'] },
      { complement: 'C' }
    ])('when %o is different, should return false', (change) => {
      expect(new Address(value).equals(new Address({ ...value, ...change }))).toBe(false)
    })

    test('when an optional field is undefined or missing, should return true', () => {
      const first = new Address({ street: 'A', complement: undefined, geo: { city: 'X', zip: undefined } })
      const second = new Address({ street: 'A', geo: { city: 'X' } })

      expect(first.equals(second)).toBe(true)
    })

    test('when the class is different, should return false', () => {
      expect(new Address(value).equals(new OtherAddress(value))).toBe(false)
    })

    test.each([null, undefined, 'A', { street: 'A' }])('when compared with %p, should return false', (other) => {
      expect(new Address({ street: 'A' }).equals(other)).toBe(false)
    })
  })
})
