/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/locale.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import type { LocaleRequest } from '../locale';
import { Locale } from '../locale'

describe(Locale.name, () => {
  afterEach(() => {
    Locale.setDefault('en-US')
  })

  describe('normalize', () => {
    test.each([
      ['en', 'en-US'],
      ['pt', 'pt-BR'],
      ['es', 'es-ES'],
      ['en-US', 'en-US'],
      ['pt-BR', 'pt-BR'],
      ['es-ES', 'es-ES']
    ])('when the locale is %p, should return %p', (input, expected) => {
      expect(Locale.normalize(input)).toBe(expected)
    })

    test.each(['fr-FR', '', 'PT-BR', undefined])(
      'when the locale %p is not supported, should return the default locale',
      (input) => {
        Locale.setDefault('pt-BR')

        expect(Locale.normalize(input)).toBe('pt-BR')
      }
    )
  })

  describe('runRequest', () => {
    const currentLocaleFor = (request: LocaleRequest) => Locale.runRequest(request, () => Locale.getCurrent())

    test('when the lang query is present, should prefer it over Accept-Language', () => {
      const locale = currentLocaleFor({ query: { lang: 'es' }, headers: { 'accept-language': 'pt-BR' } })

      expect(locale).toBe('es-ES')
    })

    test('when only Accept-Language is present, should use its first entry without quality', () => {
      const locale = currentLocaleFor({ headers: { 'accept-language': 'pt-BR;q=0.9,en-US;q=0.8' } })

      expect(locale).toBe('pt-BR')
    })

    test('when Accept-Language is an array, should use the first value', () => {
      const locale = currentLocaleFor({ headers: { 'accept-language': ['es-ES,en', 'pt-BR'] } })

      expect(locale).toBe('es-ES')
    })

    test('when no language is sent, should use the default locale', () => {
      Locale.setDefault('pt-BR')

      expect(currentLocaleFor({ query: {}, headers: {} })).toBe('pt-BR')
    })

    test('when the lang query is not supported, should use the default locale', () => {
      Locale.setDefault('es-ES')

      expect(currentLocaleFor({ query: { lang: 'fr' }, headers: { 'accept-language': 'pt-BR' } })).toBe('es-ES')
    })

    test('when the callback returns a value, should return it', () => {
      expect(Locale.runRequest({ headers: {} }, () => 42)).toBe(42)
    })
  })

  describe('getCurrent', () => {
    test('when outside a locale context, should return the default locale', () => {
      Locale.setDefault('es-ES')

      expect(Locale.getCurrent()).toBe('es-ES')
    })

    test('when inside a locale context, should return the context locale', () => {
      const locale = Locale.run('pt-BR', () => Locale.getCurrent())

      expect(locale).toBe('pt-BR')
    })

    test('when concurrent contexts run, should keep each locale isolated', async () => {
      const read = (locale: 'pt-BR' | 'es-ES') =>
        Locale.run(locale, async () => {
          await new Promise((resolve) => setImmediate(resolve))
          return Locale.getCurrent()
        })

      await expect(Promise.all([read('pt-BR'), read('es-ES')])).resolves.toEqual(['pt-BR', 'es-ES'])
    })
  })
})
