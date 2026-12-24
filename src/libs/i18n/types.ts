import type { PathValue, TranslateOptions } from 'nestjs-i18n'

import type { TranslationLanguage } from '@/utils/locale'
import type { OmitProperties } from '@/utils/types'

import type { I18nPath, I18nTranslations } from './languages/i18n.generated'

export { TranslateOptions } from 'nestjs-i18n'

export type I18nTranslateInput<K extends I18nPath = I18nPath> = {
  key: K
  options?: OmitProperties<TranslateOptions, `lang`> & { lang: TranslationLanguage }
}

export type I18nTranslateOuput<K extends I18nPath> = PathValue<I18nTranslations, K>
