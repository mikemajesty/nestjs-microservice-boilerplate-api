/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/with-error-context.md
 */
import { ApiInternalServerException, BaseException } from '../exception'

/**
 * Adds the declaring class and method as context to rejected async operations.
 * Preserves existing contexts and BaseException identity, even when immutable.
 * Other values that cannot receive a context are wrapped with the original cause.
 *
 * @example
 * @WithErrorContext()
 * async method(): Promise<string> {
 *
 * }
 *
 * The context will automatically be 'className.methodName'
 */
export function WithErrorContext(input?: WithErrorContextInput) {
  // Restricted to methods that return a Promise: the wrapper is async, so applying it to a
  // sync method would silently change its return type.
  return function <T extends AsyncMethod>(
    target: object,
    propertyKey: string | symbol,
    descriptor: TypedPropertyDescriptor<T>
  ) {
    const originalMethod = descriptor.value as T
    const className = target.constructor.name
    const methodName = String(propertyKey)
    const context = `${className}.${methodName}`

    descriptor.value = async function (this: unknown, ...args: Parameters<T>) {
      try {
        return await originalMethod.apply(this, args)
      } catch (error) {
        const existingContext = getErrorContext(error)
        const mappedError = input?.map ? input.map(error) : error
        const mappedContext = getErrorContext(mappedError)

        if (mappedContext != null) {
          throw mappedError
        }

        const contextToApply = existingContext ?? context
        const added = addErrorContext(mappedError, contextToApply)

        if (added) {
          throw mappedError
        }

        throw new ApiInternalServerException({
          message: getErrorMessage(mappedError),
          metadata: { context: contextToApply, cause: error, code: 'APPLY_ERROR_CONTEXT' }
        })
      }
    } as T

    return descriptor
  }
}

/** Anything that can carry properties: `throw` accepts any value, including functions. */
function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
}

function getErrorContext(error: unknown): string | undefined {
  if (!isObjectLike(error) || !('context' in error)) return undefined

  return typeof error.context === 'string' ? error.context : undefined
}

function addErrorContext(error: unknown, context: string): boolean {
  if (!isObjectLike(error)) return false

  const descriptor = Object.getOwnPropertyDescriptor(error, 'context')
  const added = Reflect.defineProperty(
    error,
    'context',
    descriptor
      ? { value: context }
      : { value: context, enumerable: error instanceof BaseException, configurable: true, writable: true }
  )

  return added || error instanceof BaseException
}

function getErrorMessage(error: unknown): string {
  return isObjectLike(error) && 'message' in error && typeof error.message === 'string' ? error.message : String(error)
}

// `never[]` accepts methods with any parameter list (parameters are contravariant).
type AsyncMethod = (...args: never[]) => Promise<unknown>

export type WithErrorContextInput = {
  map: (error: unknown) => unknown
}
