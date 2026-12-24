import type { I18nService as Service } from 'nestjs-i18n'

import { Locale } from '@/utils/locale'
import { TestUtils } from '@/utils/test'
import type { DeepPartial } from '@/utils/types'

import type { II18nAdapter } from '../adapter'
import type { I18nTranslations } from '../languages/i18n.generated'
import { I18nService } from '../service'

describe(I18nService.name, () => {
  const translate = jest.fn()
  const service: II18nAdapter = new I18nService({ translate } as DeepPartial<
    Service<I18nTranslations>
  > as Service<I18nTranslations>)

  beforeEach(() => {
    translate.mockReset()
    translate.mockReturnValue('Hola')
  })

  afterEach(() => {
    Locale.setDefault('en-US')
  })

  test.each([
    ['en-US', 'en'],
    ['pt-BR', 'pt'],
    ['es-ES', 'es']
  ] as const)('uses the request locale %s as translation language %s', (locale, language) => {
    Locale.run(locale, () => service.translate({ key: 'info.HELLO' }))

    TestUtils.expectToHaveBeenCalledWith(translate, 'info.HELLO', { returnObjects: true, lang: language })
  })

  test('uses an explicitly provided translation language over the request locale', () => {
    Locale.run('es-ES', () => service.translate({ key: 'info.HELLO', options: { lang: 'pt' } }))

    TestUtils.expectToHaveBeenCalledWith(translate, 'info.HELLO', { lang: 'pt', returnObjects: true })
  })
})
