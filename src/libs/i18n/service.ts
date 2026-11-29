/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/i18n.md
 */
import { Injectable } from '@nestjs/common'
import { I18nContext, I18nService as Service } from 'nestjs-i18n'

import { II18nAdapter } from './adapter'
import { I18nPath, I18nTranslations } from './languages/i18n.generated'
import { I18nTranslateInput, I18nTranslateOuput } from './types'

@Injectable()
export class I18nService implements II18nAdapter {
  constructor(private readonly i18n: Service<I18nTranslations>) {}

  translate<K extends I18nPath>({ key, options }: I18nTranslateInput<K>): I18nTranslateOuput<K> {
    return this.i18n.translate(key, {
      lang: options?.lang ?? I18nContext.current()?.lang,
      returnObjects: true,
      ...options
    }) as I18nTranslateOuput<K>
  }
}
