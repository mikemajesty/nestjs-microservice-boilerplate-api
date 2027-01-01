/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/with-error-operation.md
 */

import { ApiInternalServerException, BaseException } from '../exception'
import { ObjectUtils } from '../object'

/**
 * Adds the declaring class and method as the operation for thrown errors.
 * Preserves existing operations and BaseException identity, even when immutable.
 * Other values that cannot receive an operation are wrapped with the original cause.
 *
 * @example
 * @Injectable()
 * @WithErrorOperation()
 * export class UserService {
 *   async create(): Promise<string> {}
 * }
 *
 * The operation will automatically be 'className.methodName'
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

  const operation = `${className}.${String(propertyKey)}`
  const originalMethod = descriptor.value as AsyncMethod

  descriptor.value = function (this: unknown, ...args: Parameters<AsyncMethod>) {
    try {
      const result = originalMethod.apply(this, args)

      return isPromiseLike(result)
        ? Promise.resolve(result).catch((error) => handleError(error, operation, input))
        : result
    } catch (error) {
      return handleError(error, operation, input)
    }
  }

  for (const key of Reflect.getOwnMetadataKeys(originalMethod)) {
    Reflect.defineMetadata(key, Reflect.getOwnMetadata(key, originalMethod), descriptor.value)
  }

  Object.defineProperty(prototype, propertyKey, descriptor)
}

const handleError = (error: unknown, operation: string, input?: WithErrorOperationInput): never => {
  const existingOperation = getErrorOperation(error)
  const mappedError = input?.map ? input.map(error) : error

  if (getErrorOperation(mappedError) != null) throw mappedError

  const resolvedOperation = existingOperation ?? operation

  if (addErrorOperation(mappedError, resolvedOperation)) throw mappedError

  throw new ApiInternalServerException({
    message: getErrorMessage(mappedError),
    metadata: { operation: resolvedOperation, cause: error, code: 'APPLY_ERROR_CONTEXT' }
  })
}

const isObjectLike = (value: unknown): value is object =>
  (typeof value === 'object' && value !== null) || typeof value === 'function'

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  isObjectLike(value) && 'then' in value && typeof value.then === 'function'

const getErrorOperation = (error: unknown): string | undefined => {
  if (!isObjectLike(error) || !(ObjectUtils.nameOf<BaseException>('operation') in error)) return undefined

  const operation = (error as Partial<BaseException>).operation

  return typeof operation === 'string' ? operation : undefined
}

const addErrorOperation = (error: unknown, operation: string): boolean => {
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
