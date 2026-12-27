/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/types.md
 */
import type { ClientSession, Connection, Model, PaginateModel } from 'mongoose'
import type { EntityManager } from 'typeorm'
import type { z } from 'zod'

export type ZodInferSchema<T extends object> = {
  [Key in keyof T]-?: Equals<T[Key], NonUndefined<T[Key]>> extends false
    ? | z.ZodOptional<z.ZodType<NonNullable<T[Key]>>>
      | z.core.$ZodPipe<z.ZodOptional<z.ZodType<unknown>>, z.ZodType<T[Key]>>
    : z.ZodType<T[Key]> | z.core.$ZodPipe<z.ZodType<unknown>, z.ZodType<T[Key]>>
}

export type EntityPartialKeys<T> = {
  [P in keyof T as P extends ProtectedKeys ? never : NonNullable<T[P]> extends AnyFunction ? never : P]?: T[P]
}

export type ArrayKeys<T> = {
  [K in keyof T as T[K] extends readonly unknown[] ? K : never]: T[K]
}

export type PredicateType<T> = (item: EntityPartialKeys<T>) => boolean

export interface IMongoSchema<T> {
  repository(connection: Connection): PaginateModel<T> | Model<T>
}

export interface IPostgresSchema {
  repository(): AnyFunction | string
}

// oxlint-disable-next-line typescript/no-explicit-any
export type AnyType = any

export type AnyFunction = Function

export type DatabaseTransaction = EntityManager | ClientSession

export type DeepPartial<T> =
  | T
  | (T extends Array<infer U>
      ? DeepPartial<U>[]
      : T extends Map<infer K, infer V>
        ? Map<DeepPartial<K>, DeepPartial<V>>
        : T extends Set<infer M>
          ? Set<DeepPartial<M>>
          : T extends object
            ? {
                [K in keyof T]?: DeepPartial<T[K]>
              }
            : T)

type KnownKeys<T> = {
  [K in keyof T as string extends K ? never : number extends K ? never : symbol extends K ? never : K]: T[K]
}

export type OmitProperties<T, K extends keyof KnownKeys<T>> = Omit<KnownKeys<T>, K>

export type PickProperties<T, K extends keyof KnownKeys<T>> = Pick<KnownKeys<T>, K>

type Equals<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false

type NonUndefined<T> = Exclude<T, undefined>

type ProtectedKeys = '_schema' | 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'
