/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/object.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */

import type { ISecretsAdapter } from '@/infra/secrets/adapter'

import { ObjectUtils } from '../object'

describe(ObjectUtils.name, () => {
  describe(ObjectUtils.nameOf.name, () => {
    test('when the type is an abstract class, should return the instance property name', () => {
      expect(ObjectUtils.nameOf<ISecretsAdapter>('HTTP_REQUEST_TIMEOUT_MS')).toBe('HTTP_REQUEST_TIMEOUT_MS')
    })

    test('when the type is a class constructor, should return the static property name', () => {
      class Example {
        static readonly PROPERTY = 'value'
      }

      const propertyName = ObjectUtils.nameOf<typeof Example>('PROPERTY')

      expect(Example[propertyName]).toBe('value')
    })
  })

  describe(ObjectUtils.reach.name, () => {
    test('when the selector uses &&, should throw a TypeError', () => {
      const obj = { a: { b: 'wrong' }, b: 'expected' }

      expect(() => ObjectUtils.reach(obj, (o) => o.a && o.b)).toThrow(TypeError)
    })

    test('when the selector reads two properties, should throw a TypeError', () => {
      const obj = { first: { second: 'wrong' }, second: 'other' }

      expect(() => ObjectUtils.reach(obj, (o) => [o.first, o.second] as never)).toThrow(TypeError)
    })

    test('when the root is null and the selector is invalid, should throw a TypeError', () => {
      const obj = null as { items: string[] } | null

      expect(() => ObjectUtils.reach(obj, (o) => o.items[0])).toThrow(TypeError)
    })

    test('when the property exists, should return its value', () => {
      const obj = { id: '123' }

      expect(ObjectUtils.reach(obj, (o) => o.id)).toBe('123')
    })

    test('when the property belongs to a class instance, should return its value', () => {
      class Example {
        readonly id = '123'
      }

      expect(ObjectUtils.reach(new Example(), (o) => o.id)).toBe('123')
    })

    test('when the property is inherited from a base class, should return its value', () => {
      class BaseEntity {
        get id(): string {
          return '123'
        }
      }

      class Example extends BaseEntity {}

      expect(ObjectUtils.reach(new Example(), (o) => o.id)).toBe('123')
    })

    test('when the property is nested, should return its value', () => {
      const obj = {
        user: {
          profile: {
            name: 'Mike'
          }
        }
      }

      expect(ObjectUtils.reach(obj, (o) => o.user.profile.name)).toBe('Mike')
    })

    test('when an intermediate property is null, should return undefined', () => {
      const obj = {
        user: null as { name: string } | null
      }

      expect(ObjectUtils.reach(obj, (o) => o.user.name)).toBeUndefined()
    })

    test('when an intermediate property is undefined, should return undefined', () => {
      const obj = {
        user: undefined as { name: string } | undefined
      }

      expect(ObjectUtils.reach(obj, (o) => o.user.name)).toBeUndefined()
    })

    test('when the root object is null, should return undefined', () => {
      const obj = null as { id: string } | null

      expect(ObjectUtils.reach(obj, (o) => o.id)).toBeUndefined()
    })

    test('when the root object is undefined, should return undefined', () => {
      const obj = undefined as { id: string } | undefined

      expect(ObjectUtils.reach(obj, (o) => o.id)).toBeUndefined()
    })

    test('when the resolved property is null, should return the default value', () => {
      const obj = { value: null as string | null }

      expect(ObjectUtils.reach(obj, (o) => o.value, 'default')).toBe('default')
    })

    test('when the resolved property is undefined, should return the default value', () => {
      const obj = { value: undefined as string | undefined }

      expect(ObjectUtils.reach(obj, (o) => o.value, 'default')).toBe('default')
    })

    test('when an intermediate property is null, should return the default value', () => {
      const obj = {
        user: null as { name: string } | null
      }

      expect(ObjectUtils.reach(obj, (o) => o.user.name, 'default')).toBe('default')
    })

    test('when the root object is null, should return the default value', () => {
      const obj = null as { id: string } | null

      expect(ObjectUtils.reach(obj, (o) => o.id, 'default')).toBe('default')
    })

    test('when the selector accesses an array index, should throw a TypeError', () => {
      const obj = {
        items: ['first', 'second']
      }

      expect(() => ObjectUtils.reach(obj, (o) => o.items[0])).toThrow(TypeError)
    })
  })

  test('when the source contains constructor and prototype properties, should copy them', () => {
    const target: Record<string, unknown> = {}
    const source = {
      constructor: 'custom-constructor',
      prototype: 'custom-prototype'
    }

    ObjectUtils.mergeShallow(target, source)

    expect(target).toEqual(source)
  })

  describe(ObjectUtils.mergeShallow.name, () => {
    test('when the source has a symbol key, should copy it', () => {
      const key = Symbol('key')
      const target: Record<symbol, string> = {}

      ObjectUtils.mergeShallow(target, { [key]: 'value' })

      expect(target[key]).toBe('value')
    })
  })

  describe(ObjectUtils.isEmpty.name, () => {
    test('when the value is a Map with entries, should return false', () => {
      expect(ObjectUtils.isEmpty(new Map([['a', 1]]))).toBe(false)
    })
  })
})
