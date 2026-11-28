/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/uuid.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { validate, version } from 'uuid'

import { ApiInternalServerException } from '../exception'
import { UUIDUtils } from '../uuid'

describe(UUIDUtils.name, () => {
  const namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

  describe('v4', () => {
    test('when called, should return a valid v4 UUID', () => {
      const id = UUIDUtils.v4()

      expect(validate(id)).toBe(true)
      expect(version(id)).toBe(4)
    })

    test('when called twice, should return different IDs', () => {
      expect(UUIDUtils.v4()).not.toBe(UUIDUtils.v4())
    })
  })

  describe('v7', () => {
    test('when called, should return a valid v7 UUID', () => {
      const id = UUIDUtils.v7()

      expect(validate(id)).toBe(true)
      expect(version(id)).toBe(7)
    })

    test('when called in sequence, should return IDs sorted by creation', () => {
      const ids = Array.from({ length: 100 }, () => UUIDUtils.v7())

      expect([...ids].sort()).toEqual(ids)
    })
  })

  describe('v5', () => {
    test('when called with the same name and namespace, should return the same ID', () => {
      const first = UUIDUtils.v5('user@email.com', namespace)

      expect(UUIDUtils.v5('user@email.com', namespace)).toBe(first)
      expect(version(first)).toBe(5)
    })

    test('when called with different names, should return different IDs', () => {
      expect(UUIDUtils.v5('a', namespace)).not.toBe(UUIDUtils.v5('b', namespace))
    })

    test('when the namespace is not a UUID, should expect an error', () => {
      expect(() => UUIDUtils.v5('a', 'not-a-uuid')).toThrow(ApiInternalServerException)
    })
  })
})
