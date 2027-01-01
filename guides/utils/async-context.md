# Async Context

`AsyncContext<T>` is a thin, typed wrapper around Node's `AsyncLocalStorage`. It propagates a value across an asynchronous call chain — a request handler and everything it `await`s — without threading that value through every function signature in between. The request store carries distinct correlation, request, trace, and span IDs; see [Request Context](./request-context.md).

## Why

Passing cross-cutting data (a deadline, the current trace id, the caller's locale) as an explicit parameter means touching every layer that sits between where the value is produced (an interceptor) and where it's consumed (deep inside a repository or HTTP client). `AsyncContext` avoids that: a value is attached once, at the top of the call chain, and any code running inside that chain — including code reached through `await`, `Promise.then`, or timers — can read it back, with no risk of leaking across concurrent requests.

## Usage

Each cross-cutting concern owns its own `AsyncContext<T>` instance as a private static field of its class, and exposes a small, typed API over it. Consumers never interact with `AsyncContext` directly. Keeping the instance `static` guarantees a single storage per process, so the code that writes the value and the code that reads it share the same context.

```ts
import { AsyncContext } from '@/utils/async-context'

export class Deadline {
  private static readonly context = new AsyncContext<Deadline>()

  constructor(public readonly expiresAt: number) {}

  static getCurrent(): Deadline | undefined {
    return Deadline.context.getCurrent()
  }

  run<T>(callback: () => T): T {
    return Deadline.context.run(this, callback)
  }
}
```

```ts
// Somewhere at the edge (an interceptor), attach the value for the whole request:
deadline.run(() => next.handle())

// Anywhere deeper in that same call chain, read it back without any parameter:
const deadline = Deadline.getCurrent()
```

## Existing consumers

- [`Deadline`](./deadline.md) — propagates the remaining time budget of the current inbound HTTP request.
- [`RequestContextStore`](../../src/utils/request/context.ts) — propagates correlation ID, request ID, OpenTelemetry trace/span IDs, and authorization. See [Request Context](./request-context.md) for what each ID means and where it is used.
- [`Locale`](./locale.md) — propagates the current request's locale, used by [`Schema`](./schema.md) for translated validation messages.

## When not to use it

`AsyncContext` is for values that are implicit and cross-cutting (every layer may need to read them, but very few actually produce them). If a value is only needed by the function directly calling you, pass it as a regular parameter instead — it's simpler to read, test, and type-check.
