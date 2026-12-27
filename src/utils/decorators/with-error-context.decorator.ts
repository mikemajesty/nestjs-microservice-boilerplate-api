/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/with-error-context.md
 */

import { ApiInternalServerException, BaseException } from '../exception'
import { ObjectUtils } from '../object'

/**
 * Adds the declaring class and method as context to rejected operations.
 * Preserves existing contexts and BaseException identity, even when immutable.
 * Other values that cannot receive a context are wrapped with the original cause.
 *
 * @example
 * @WithErrorOperation()
 * @Injectable()
 * export class UserService {
 *   async create(): Promise<string> {}
 * }
 *
 * The context will automatically be 'className.methodName'
 */
export const WithErrorOperation =
  (input?: WithErrorOperationInput): ClassDecorator =>
  (target) => {
    decorateMethods(target, input)
  }

const decorateMethods = (target: Function, input?: WithErrorOperationInput): void => {
  if (typeof target !== 'function' || !target.prototype) {
    throw new TypeError('@WithErrorOperation can only be applied to classes')
  }
  const prototype = target.prototype as object
  const properties = [...Object.getOwnPropertyNames(prototype), ...Object.getOwnPropertySymbols(prototype)]

  properties
    .filter((propertyKey) => propertyKey !== 'constructor')
    .forEach((propertyKey) => decorateMethod(prototype, target.name, propertyKey, input))
}

const decorateMethod = (
  prototype: object,
  className: string,
  propertyKey: string | symbol,
  input?: WithErrorOperationInput
): void => {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, propertyKey)

  if (!descriptor || typeof descriptor.value !== 'function') return

  const context = `${className}.${String(propertyKey)}`
  const originalMethod = descriptor.value as AsyncMethod

  descriptor.value = function (this: unknown, ...args: Parameters<AsyncMethod>) {
    try {
      const result = originalMethod.apply(this, args)

      return isPromiseLike(result)
        ? Promise.resolve(result).catch((error) => handleError(error, context, input))
        : result
    } catch (error) {
      return handleError(error, context, input)
    }
  }

  for (const key of Reflect.getOwnMetadataKeys(originalMethod)) {
    Reflect.defineMetadata(key, Reflect.getOwnMetadata(key, originalMethod), descriptor.value)
  }

  Object.defineProperty(prototype, propertyKey, descriptor)
}

const handleError = (error: unknown, context: string, input?: WithErrorOperationInput): never => {
  const existingOperation = getErrorContext(error)
  const mappedError = input?.map ? input.map(error) : error

  if (getErrorContext(mappedError) != null) throw mappedError

  const operation = existingOperation ?? context

  if (addErrorContext(mappedError, operation)) throw mappedError

  throw new ApiInternalServerException({
    message: getErrorMessage(mappedError),
    metadata: { operation, cause: error, code: 'APPLY_ERROR_CONTEXT' }
  })
}

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  isObjectLike(value) && 'then' in value && typeof value.then === 'function'

const getErrorContext = (error: unknown): string | undefined => {
  if (!isObjectLike(error) || !(ObjectUtils.nameOf<BaseException>('operation') in error)) return undefined

  const operation = (error as Partial<BaseException>).operation

  return typeof operation === 'string' ? operation : undefined
}

const addErrorContext = (error: unknown, operation: string): boolean => {
  if (!isObjectLike(error)) return false

  const descriptor = Object.getOwnPropertyDescriptor(error, 'operation')

  const added = Reflect.defineProperty(
    error,
    'operation',
    descriptor
      ? { value: operation }
      : {
          value: operation,
          enumerable: error instanceof BaseException,
          configurable: true,
          writable: true
        }
  )

  return added || error instanceof BaseException
}

const getErrorMessage = (error: unknown): string =>
  isObjectLike(error) && 'message' in error && typeof error.message === 'string' ? error.message : String(error)

type AsyncMethod = (...args: never[]) => unknown

export type WithErrorOperationInput = {
  map?: (error: unknown) => unknown
}
