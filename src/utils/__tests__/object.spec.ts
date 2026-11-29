/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/object.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */

import type { ISecretsAdapter } from '@/infra/secrets/adapter'

import { ObjectUtils } from '../object'

describe(ObjectUtils.name, () => {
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
