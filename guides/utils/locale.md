# Locale

`Locale` keeps the locale of the current request in an [`AsyncContext`](./async-context.md), so any code in that request's call chain can read it without receiving it as a parameter. [`Schema`](./schema.md) uses it to translate validation messages.

## Supported locales

- `en-US` (initial default)
- `pt-BR`
- `es-ES`

## API

```typescript
import { Locale } from '@/utils/locale'

Locale.normalize('pt') // 'pt-BR'
Locale.setDefault('pt-BR') // fallback for unsupported values and for contexts without a locale
Locale.getDefault() // 'pt-BR'
Locale.normalize('fr-FR') // 'pt-BR' (unsupported values fall back to the default)

Locale.run('es-ES', () => {
  Locale.getCurrent() // 'es-ES'
})

Locale.getCurrent() // outside any context: the default locale

// Resolves the locale from a request (?lang= first, then Accept-Language, then the default)
// and runs the callback with it
Locale.runRequest({ query: { lang: 'pt' }, headers: {} }, () => {
  Locale.getCurrent() // 'pt-BR'
})
```

`runRequest` only needs `query.lang` and `headers['accept-language']`, so a Fastify or Express request can be passed directly.

## How it is wired

- `initI18n(defaultLocale)` in [`schema.ts`](../../src/utils/schema.ts) calls `Locale.setDefault`, so requests without a supported language use that default, and configures Zod to pick its error messages from `Locale.getCurrent()`.
- The `onRequest` hook in `main.ts` wraps the request in `Locale.runRequest(request, ...)`. Use `Locale.run` directly when there is no request, such as in tests or background jobs.

Concurrent requests keep their own locale, because each one runs in its own async context.
