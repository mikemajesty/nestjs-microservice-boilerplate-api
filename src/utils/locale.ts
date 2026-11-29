/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/locale.md
 */
import { AsyncContext } from './async-context'

export const SUPPORTED_LOCALES = {
  'en-US': 'en',
  'pt-BR': 'pt',
  'es-ES': 'es'
} as const

export type SupportedLocale = keyof typeof SUPPORTED_LOCALES

export type TranslationLanguage = (typeof SUPPORTED_LOCALES)[SupportedLocale]

const LOCALE_ALIASES: Record<string, SupportedLocale> = {
  en: 'en-US',
  pt: 'pt-BR',
  es: 'es-ES',
  'en-US': 'en-US',
  'pt-BR': 'pt-BR',
  'es-ES': 'es-ES'
}

export class Locale {
  private static readonly storage = new AsyncContext<SupportedLocale>()
  private static defaultLocale: SupportedLocale = 'en-US'

  private constructor() {}

  static setDefault(locale: SupportedLocale): void {
    Locale.defaultLocale = locale
  }

  static getDefault(): SupportedLocale {
    return Locale.defaultLocale
  }

  static run<T>(locale: SupportedLocale, callback: () => T): T {
    return Locale.storage.run(locale, callback)
  }

  /** Locale of the current async context, or the default locale when none was set. */
  static getCurrent(): SupportedLocale {
    return Locale.storage.getCurrent() || Locale.defaultLocale
  }

  /** Maps a raw value (`pt`, `pt-BR`, ...) to a supported locale, falling back to the default locale. */
  static normalize(locale?: string): SupportedLocale {
    return LOCALE_ALIASES[`${locale}`] || Locale.defaultLocale
  }

  /**
   * Runs the callback with the caller's locale: `?lang=` first, then the first
   * `Accept-Language` entry, then the default locale. Typed by shape so it works with
   * any HTTP framework's request object.
   */
  static runRequest<T>(request: LocaleRequest, callback: () => T): T {
    return Locale.run(Locale.resolve(request), callback)
  }

  private static resolve(request: LocaleRequest): SupportedLocale {
    const languageQuery = request.query?.lang
    const acceptLanguage = request.headers['accept-language']
    const firstAcceptLanguage = Array.isArray(acceptLanguage) ? acceptLanguage[0] : acceptLanguage
    const acceptLanguageLocale = firstAcceptLanguage?.split(',')[0].split(';')[0]

    return Locale.normalize(languageQuery || acceptLanguageLocale)
  }
}

export type LocaleRequest = {
  query?: { lang?: string }
  headers: { 'accept-language'?: string | string[] }
}
