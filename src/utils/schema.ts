/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/schema.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { z } from 'zod'

import { LoggerService } from '@/infra/logger/service'

import type { SupportedLocale } from './locale'
import { Locale } from './locale'

export const Schema = {
  ...z,
  mock: <T extends z.ZodType>(schema: T) => ZodMockSchema.create(schema)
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
  LoggerService.log(`i18n initialized with ${defaultLocale}`)
}

export type InferSchema<T extends z.ZodType> = z.infer<T>
export type InferSchemaInput<T extends z.ZodType> = z.input<T>

export const ZodException = z.ZodError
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
