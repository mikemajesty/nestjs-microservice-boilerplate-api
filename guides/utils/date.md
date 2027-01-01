# Date and time

`DateUtils` is built on the native Temporal API. The project runs Node.js 26 or newer, where Temporal is available without a polyfill. The TypeScript configuration includes `ESNext.Temporal` so the native types are available at compile time.

## Pick the type that describes the value

- `Temporal.Instant` represents an exact point in time, independent of a timezone. Use it for timestamps, event times, deadlines, and persisted moments.
- `Temporal.PlainDate` represents a calendar date without a time or timezone. Use it for birthdays, holidays, and billing dates that are defined by date only.
- `Temporal.ZonedDateTime` represents an exact point viewed in a named timezone. Use it for appointments and calendar operations that follow local time.
- `Date` is kept at database and library boundaries that expect JavaScript dates. Convert to it explicitly with `DateUtils.toDate()`.

Do not parse a local wall-clock value such as `2026-03-08T02:30` as an instant. It has no timezone or UTC offset, and it may be ambiguous during a daylight-saving transition. Use an instant string with `Z` or an offset, or resolve a local time with an explicit timezone.

## API

### Get and convert values

```typescript
const instant = DateUtils.nowInstant() // Temporal.Instant
const databaseDate = DateUtils.now() // Date

const parsedInstant = DateUtils.toInstant('2026-03-08T12:30:00-03:00')
const plainDate = DateUtils.toCalendarDate('2026-03-08')
const localView = DateUtils.toZonedDateTime(instant, 'America/Sao_Paulo')

const date = DateUtils.toDate(instant)
const epochMilliseconds = DateUtils.toTimestamp(instant)
const iso = DateUtils.toIso(instant)
```

`toInstant()` accepts a `Date`, a `Temporal.Instant`, or an ISO timestamp with `Z` or an explicit offset. `toCalendarDate()` accepts only `YYYY-MM-DD` or a `Temporal.PlainDate`. These methods reject invalid input instead of silently interpreting it in the server's local timezone. Invalid input throws `ApiBadRequestException` (HTTP 400).

`addDays()`, `subtractDays()`, `addTime()` and `subtractTime()` preserve the kind of value they receive. Instant arithmetic returns `Date`, ISO string or `Temporal.Instant`; day arithmetic also accepts and returns `YYYY-MM-DD` strings or `Temporal.PlainDate`. ISO timestamp strings are returned in UTC with millisecond precision.

`toDate()` converts to JavaScript `Date` and therefore has millisecond precision. Keep the `Temporal.Instant` when sub-millisecond precision matters.

### Format for people

Use `format()` with an explicit locale and timezone when displaying a value. It accepts `Intl.DateTimeFormatOptions`, not Luxon format tokens.

```typescript
const display = DateUtils.format(instant, {
  locale: 'pt-BR',
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short'
})
```

Formatting is for presentation and should not be used for persistence or comparisons. Use `toIso()` for a stable UTC string with millisecond precision.

### Compare instants

```typescript
if (DateUtils.isAfter(expiration, DateUtils.nowInstant())) {
  // The expiration is still in the future.
}

if (DateUtils.isBefore(requestedAt, DateUtils.nowInstant())) {
  // The request time has passed.
}
```

The comparison methods accept `Temporal.Instant`, `Date`, or an ISO timestamp with an offset.

### Add elapsed time or calendar days

Use elapsed-time methods for durations such as a timeout or a 30-minute window:

```typescript
const cutoff = DateUtils.subtractTime(DateUtils.nowInstant(), { minutes: 30 })
const retryAt = DateUtils.addTime(cutoff, { seconds: 10 })
```

Elapsed-time inputs support hours, minutes, seconds, milliseconds, microseconds, and nanoseconds. They do not accept calendar units such as days.

Use calendar-day methods when the desired result should preserve the local clock time in a timezone:

```typescript
const nextLocalDay = DateUtils.addDays(DateUtils.toInstant('2026-03-07T07:00:00-05:00'), 1, 'America/New_York')
```

The default timezone for calendar-day arithmetic is UTC. A calendar day in a timezone can represent 23 or 25 elapsed hours across daylight-saving changes. Use `addTime(..., { hours: 24 })` when the requirement is exactly 24 hours.

### Validate a timezone

```typescript
if (!DateUtils.isValidTimeZone(input.timeZone)) {
  throw new ApiBadRequestException({ message: 'invalidTimezone' })
}
```

`toZonedDateTime()`, `format()`, and calendar-day arithmetic validate the supplied timezone and throw `ApiBadRequestException` for an invalid zone.

## Application boundaries

Keep `Temporal.Instant` in date/time logic. Convert to `Date` when calling MongoDB, TypeORM, or another API that expects JavaScript `Date`:

```typescript
const createdAt = DateUtils.toDate(DateUtils.nowInstant())
const recentlyCreatedAfter = DateUtils.toDate(DateUtils.subtractTime(DateUtils.nowInstant(), { minutes: 30 }))
```

For a date-only business value, keep `Temporal.PlainDate`; do not convert it to midnight UTC unless the domain explicitly defines that conversion.

## Runtime and formatting configuration

The project pins Node 26 in `.nvmrc` and the Docker build. `DateUtils` uses the built-in Temporal global, so older Node versions are not supported by this utility. The previous `DATE_FORMAT` environment variable and Luxon token patterns are no longer used. Use `Intl.DateTimeFormatOptions` at display call sites.
