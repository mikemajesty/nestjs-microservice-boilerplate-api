/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/schema.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { blue, gray, green } from 'colorette'
import { z } from 'zod'

import { name } from '../../package.json'
import { DateUtils } from './date'
import type { SupportedLocale } from './locale'
import { Locale } from './locale'

export const CreatedAtEntitySchema = z.date().optional()
export const UpdatedAtEntitySchema = z.date().optional()
export const DeletedAtEntitySchema = z.date().nullish()

export const Schema = {
  ...z,

  /**
   * Creates a mock data generator for the given schema.
   *
   * @example
   * const user = Schema.mock(UserEntitySchema).generate({ overrides: { name: 'John' } })
   *
   * @param schema - Zod schema used to generate the mock data.
   * @returns A mock generator bound to the schema.
   */
  mock: <T extends z.ZodType>(schema: T) => ZodMockSchema.create(schema),

  /**
   * Lifecycle date fields shared by every entity schema.
   *
   * - `createdAt` and `updatedAt`: optional dates.
   * - `deletedAt`: nullish date, used for soft delete.
   *
   * Attach it with `.extend`, so each entity does not redeclare the dates.
   *
   * @example
   * export const UserEntitySchema = Schema.object({
   *   id: Schema.uuid(),
   *   name: Schema.string()
   * }).extend(Schema.EntityFields)
   */
  EntityFields: {
    createdAt: CreatedAtEntitySchema,
    updatedAt: UpdatedAtEntitySchema,
    deletedAt: DeletedAtEntitySchema
  }
}

const zodLocaleErrors = {
  'en-US': z.locales.en().localeError,
  'pt-BR': z.locales.pt().localeError,
  'es-ES': z.locales.es().localeError
} satisfies Record<SupportedLocale, z.core.$ZodErrorMap>

const requestLocaleError: z.core.$ZodErrorMap = (issue) => {
  return zodLocaleErrors[Locale.getCurrent()](issue)
}

export const initI18n = async (defaultLocale: SupportedLocale = 'en-US') => {
  Locale.setDefault(defaultLocale)
  z.config({ localeError: requestLocaleError })
  // eslint-disable-next-line no-console
  console.log(
    `${gray('TRACE')} [${DateUtils.currentDate().toISOString()}]: [${blue(name)}] ${green(`i18n initialized with ${defaultLocale}`)}`
  )
}

export type InferSchema<T extends z.ZodType> = z.infer<T>
export type InferSchemaInput<T extends z.ZodType> = z.input<T>

export const ZodExceptionType = z.ZodError
export type ZodException = z.ZodError

export type ZodExceptionIssue = z.core.$ZodIssue

export type ZodOptionalType<T> = z.ZodOptional<z.ZodType<NonNullable<T>>>

export type {
  ZodType as BaseZodType,
  ZodAny,
  ZodArray,
  ZodBigInt,
  ZodBoolean,
  ZodCatch,
  ZodDate,
  ZodDefault,
  ZodDiscriminatedUnion,
  ZodEnum,
  ZodError,
  ZodFunction,
  ZodIntersection,
  ZodLazy,
  ZodLiteral,
  ZodMap,
  ZodNaN,
  ZodNever,
  ZodNull,
  ZodNullable,
  ZodNumber,
  ZodObject,
  ZodOptional,
  ZodPromise,
  ZodRecord,
  ZodSet,
  ZodString,
  ZodSymbol,
  ZodTuple,
  ZodUndefined,
  ZodUnion,
  ZodUnknown,
  ZodVoid
} from 'zod'
