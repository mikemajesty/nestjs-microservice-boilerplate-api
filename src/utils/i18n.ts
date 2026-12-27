import { blue, gray, green } from 'colorette'
import { z } from 'zod'

import { name } from '../../package.json'
import { DateUtils } from './date'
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

export const initI18n = (defaultLocale: SupportedLocale = 'en-US') => {
  Locale.setDefault(defaultLocale)
  z.config({ localeError: requestLocaleError })
  // eslint-disable-next-line no-console
  console.log(
    `${gray('TRACE')} [${DateUtils.currentDate().toISOString()}]: [${blue(name)}] ${green(`i18n initialized with ${defaultLocale}`)}`
  )
}
