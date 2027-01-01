/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/with-error-operation.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiInternalServerException, ApiNotFoundException, BaseException } from '@/utils/exception'
import { TestUtils } from '@/utils/test'

import { WithErrorOperation } from '../with-error-context.decorator'

@WithErrorOperation()
class CatService {
  constructor(private readonly error: unknown) {}

  async find(): Promise<never> {
    throw this.error
  }
}

describe(WithErrorOperation.name, () => {
  test('when the error has no operation, should add Class.method and rethrow the same error', async () => {
    const error = new ApiNotFoundException({ message: 'cat not found' })

    await expect(new CatService(error).find()).rejects.toBe(error)
    expect(error.operation).toBe('CatService.find')
  })

  test('when the error already has an operation, should keep it', async () => {
    const error = new ApiNotFoundException({
      message: 'cat not found',
      metadata: { operation: 'ExistingService.find', code: null }
    })

    await expect(new CatService(error).find()).rejects.toBe(error)
    expect(error.operation).toBe('ExistingService.find')
  })

  test('when the error is frozen, should wrap it with the operation and keep it as cause', async () => {
    const error = Object.freeze(TestUtils.thirdPartyError('frozen'))

    const thrown = await new CatService(error).find().catch((e: BaseException) => e)

    expect(thrown).toBeInstanceOf(ApiInternalServerException)
    TestUtils.toMatchObject<BaseException>(thrown, { message: 'frozen', operation: 'CatService.find', cause: error })
  })

  test('when a primitive is thrown, should wrap it with its string value as message', async () => {
    const thrown = await new CatService('boom').find().catch((e: BaseException) => e)

    expect(thrown).toBeInstanceOf(ApiInternalServerException)
    TestUtils.toMatchObject<BaseException>(thrown, { message: 'boom', operation: 'CatService.find' })
  })

  test('when applied to a sync method, should preserve its return value', () => {
    @WithErrorOperation()
    class SyncService {
      find(): string {
        return 'cat'
      }
    }

    expect(new SyncService().find()).toBe('cat')
  })

  test('when a sync method throws, should add the context without becoming async', () => {
    const error = TestUtils.thirdPartyError('boom')

    @WithErrorOperation()
    class SyncService {
      find(): never {
        throw error
      }
    }

    expect(() => new SyncService().find()).toThrow(error)
    expect(error).toHaveProperty('operation', 'SyncService.find')
  })

  test('when a map is provided, should add the operation to the mapped error', async () => {
    const mapped = TestUtils.thirdPartyError('mapped')

    @WithErrorOperation({ map: () => mapped })
    class MappedService {
      async find(): Promise<never> {
        throw TestUtils.thirdPartyError('original')
      }
    }

    await expect(new MappedService().find()).rejects.toBe(mapped)
    expect(mapped).toHaveProperty('operation', 'MappedService.find')
  })

  test('when a method has metadata, should keep it', () => {
    const Tag: MethodDecorator = (_target, _key, descriptor) => {
      Reflect.defineMetadata('tag', 'cat', descriptor.value as object)
    }

    @WithErrorOperation()
    class TaggedService {
      @Tag
      find(): void {}
    }

    expect(Reflect.getMetadata('tag', TaggedService.prototype.find)).toBe('cat')
  })
})
