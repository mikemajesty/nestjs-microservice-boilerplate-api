/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/with-error-context.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { ApiInternalServerException, ApiNotFoundException } from '@/utils/exception'

import { WithErrorContext } from '../with-error-context.decorator'

class CatService {
  constructor(private readonly error: unknown) {}

  @WithErrorContext()
  async find(): Promise<never> {
    throw this.error
  }
}

describe(WithErrorContext.name, () => {
  test('when the error has no context, should add Class.method and rethrow the same error', async () => {
    const error = new ApiNotFoundException({ message: 'cat not found' })

    await expect(new CatService(error).find()).rejects.toBe(error)
    expect(error.context).toBe('CatService.find')
  })

  test('when the error already has a context, should keep it', async () => {
    const error = new ApiNotFoundException({ message: 'cat not found', metadata: { context: 'Origin', code: null } })

    await expect(new CatService(error).find()).rejects.toBe(error)
    expect(error.context).toBe('Origin')
  })

  test('when the error is frozen, should wrap it with the context and keep it as cause', async () => {
    const error = Object.freeze(new Error('frozen'))

    const thrown = await new CatService(error).find().catch((e: unknown) => e)

    expect(thrown).toBeInstanceOf(ApiInternalServerException)
    expect(thrown).toMatchObject({ message: 'frozen', context: 'CatService.find', cause: error })
  })

  test('when a primitive is thrown, should wrap it with its string value as message', async () => {
    const thrown = await new CatService('boom').find().catch((e: unknown) => e)

    expect(thrown).toBeInstanceOf(ApiInternalServerException)
    expect(thrown).toMatchObject({ message: 'boom', context: 'CatService.find' })
  })

  test('when applied to a sync method, should not compile', () => {
    class SyncService {
      // @ts-expect-error WithErrorContext only accepts methods that return a Promise
      @WithErrorContext()
      find(): string {
        return 'cat'
      }
    }

    expect(SyncService).toBeDefined()
  })
})
