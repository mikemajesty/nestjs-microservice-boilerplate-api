/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/i18n.md
 */
import type { I18nPath } from './languages/i18n.generated'
import type { I18nTranslateInput, I18nTranslateOuput } from './types'

export abstract class II18nAdapter {
  abstract translate<T extends I18nPath>(input: I18nTranslateInput<T>): I18nTranslateOuput<T>
}
