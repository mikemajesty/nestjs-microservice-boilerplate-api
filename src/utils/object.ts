/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/object.md
 */
import type { AnyFunction, SchemaEntityKey } from './types'

export class ObjectUtils {
  /**
   * Returns a property name while checking it against `T` at compile time. Use the
   * instance type for instance properties and `typeof Class` for static properties.
   *
   * TypeScript types are erased at runtime, so the property name must be supplied.
   */
  static nameOf<T>(name: Extract<keyof T, string>): Extract<keyof T, string> {
    return name
  }

  /**
   * Reads a nested property path without throwing when an intermediate value is nullish.
   * Centralizes optional-chain handling in one helper, avoiding repeated nullish checks
   * and branch-coverage cases at every call site that reads a complex object.
   *
   * The selector is evaluated against a proxy to capture a simple chain of property
   * accesses. Keep it to property access only; do not use conditions, method calls,
   * arithmetic, or computed expressions in the selector. Reading more than one
   * property from the same level throws, but `||`, `??` and ternaries cannot always
   * be detected.
   *
   * Test nullish-path behavior in this helper's tests rather than duplicating those
   * defensive-path tests at each usage. Returns `defaultValue` when the object or
   * resolved value is `null` or `undefined`.
   *
   * @example
   * ```ts
   * ObjectUtils.reach(error, (e) => e.response.data.message, 'Unknown error')
   * ```
   */
  static reach<T extends object, R>(
    obj: T | null | undefined,
    selector: (obj: PropertyAccess<DeepRequired<T>>) => NotFunction<R>,
    defaultValue: NotFunction<R>
  ): NotFunction<R>

  static reach<T extends object, R>(
    obj: T | null | undefined,
    selector: (obj: PropertyAccess<DeepRequired<T>>) => NotFunction<R>
  ): NotFunction<R> | undefined
  static reach<T extends object, R>(
    obj: T | null | undefined,
    selector: (obj: PropertyAccess<DeepRequired<T>>) => NotFunction<R>,
    defaultValue?: NotFunction<R>
  ): NotFunction<R> | undefined {
    const paths = new WeakMap<object, string[]>()

    const createNode = (path: string[]): object => {
      let used = false

      const node: object = new Proxy(
        {},
        {
          get(_, key) {
            if (typeof key !== 'string' || /^\d+$/.test(key)) {
              throw new TypeError('reach: only named property access is supported')
            }

            if (used) {
              throw new TypeError('reach: selector must be a single property chain')
            }

            used = true
            return createNode([...path, key])
          }
        }
      )

      paths.set(node, path)
      return node
    }

    const selected: unknown = selector(createNode([]) as PropertyAccess<DeepRequired<T>>)
    const path = paths.get(selected as object)

    if (!path?.length) {
      throw new TypeError('reach: selector must return a property chain')
    }

    if (obj == null) return defaultValue

    const result = path.reduce<unknown>((acc, key) => (acc as Record<string, unknown> | null | undefined)?.[key], obj)

    return (result ?? defaultValue) as NotFunction<R> | undefined
  }

  /** Returns the first value that is neither `null` nor `undefined`. */
  static firstDefined<T>(...values: (T | null | undefined)[]): T | undefined {
    return values.find((v) => v !== null && v !== undefined) as T | undefined
  }

  /**
   * Creates a deep clone using the platform `structuredClone` algorithm.
   *
   * Values unsupported by `structuredClone` (such as functions) throw a
   * `DataCloneError`; custom class prototypes are not preserved.
   */
  static clone<T>(obj: T): T {
    return globalThis.structuredClone(obj)
  }

  /** Checks whether a value is an object literal or a null-prototype object. */
  static isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== 'object') return false

    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }

  /**
   * Checks whether a `Map` or `Set` has no entries, or whether any other object has
   * no own enumerable string-keyed properties.
   */
  static isEmpty(value: object): boolean {
    if (value instanceof Map || value instanceof Set) return value.size === 0

    return Object.keys(value || {}).length === 0
  }

  /**
   * Copies enumerable own properties from each source into `target`, in order.
   *
   * This is a shallow, mutating merge: later sources overwrite earlier values.
   * Nullish sources and the `__proto__` key are ignored.
   */
  static mergeShallow<T extends object>(target: T, ...sources: Partial<T>[]): T {
    for (const source of sources) {
      if (source == null) continue

      const safeSource: Record<string, unknown> = { ...source }
      delete safeSource['__proto__']

      Object.assign(target, safeSource)
    }

    return target
  }
}

type NotFunction<R> = R extends AnyFunction ? never : R

type DeepRequired<T> = T extends AnyFunction
  ? T
  : T extends
        | Date
        | RegExp
        | Map<unknown, unknown>
        | Set<unknown>
        | WeakMap<object, unknown>
        | WeakSet<object>
        | Promise<unknown>
        | readonly unknown[]
    ? T
    : T extends object
      ? {
          [K in keyof T as K extends SchemaEntityKey ? never : T[K] extends AnyFunction ? never : K]-?: DeepRequired<
            NonNullable<T[K]>
          >
        }
      : NonNullable<T>

type PropertyAccess<T> = T extends Date | RegExp | Error | Function
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? {
          [K in keyof T as K extends number ? never : T[K] extends AnyFunction ? never : K]-?: PropertyAccess<
            NonNullable<T[K]>
          >
        }
      : T
