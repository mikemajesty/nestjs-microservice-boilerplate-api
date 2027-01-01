/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/i18n.md
 */
import { z } from 'zod'

import type { SupportedLocale } from './locale'
import { Locale } from './locale'

const zodLocaleErrors = {
  'en-US': z.locales.en().localeError,
  'pt-BR': z.locales.pt().localeError,
  'es-ES': z.locales.es().localeError
} satisfies Record<SupportedLocale, z.core.$ZodErrorMap>

const requestLocaleError: z.core.$ZodErrorMap = (issue) => {
  return zodLocaleErrors[Locale.getCurrent()](issue)
}

export const initI18n = (defaultLocale: SupportedLocale = 'en-US'): { locale: string } => {
  Locale.setDefault(defaultLocale)
  z.config({ localeError: requestLocaleError })
  return { locale: defaultLocale }
}
