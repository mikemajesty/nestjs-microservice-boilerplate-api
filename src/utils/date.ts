/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/date.md
 */
import { ApiBadRequestException } from './exception'
import type { OmitProperties } from './types'

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Date helpers built on Temporal. Invalid input throws `ApiBadRequestException`.
 *
 * `addDays`, `subtractDays`, `addTime` and `subtractTime` return the same kind of value they receive:
 * `Date` → `Date`, ISO string → ISO string, `Temporal.Instant` → `Temporal.Instant`.
 */
export class DateUtils {
  static now(): Date {
    return DateUtils.toDate(DateUtils.nowInstant())
  }

  static nowIso(): string {
    return DateUtils.toIso(DateUtils.nowInstant())
  }

  static nowInstant(): Temporal.Instant {
    return Temporal.Now.instant()
  }

  static toInstant(value: InstantInput): Temporal.Instant {
    return guard(
      'DATE_INVALID_INSTANT',
      'Invalid instant. Provide a valid Date or an ISO timestamp with a UTC offset.',
      () => {
        if (value instanceof Temporal.Instant) return value
        if (value instanceof Date) return Temporal.Instant.fromEpochMilliseconds(value.getTime())
        return Temporal.Instant.from(value)
      }
    )
  }

  /** Accepts only `YYYY-MM-DD` or a `Temporal.PlainDate`. */
  static toCalendarDate(value: CalendarDateInput): Temporal.PlainDate {
    return guard('DATE_INVALID_CALENDAR_DATE', 'Invalid calendar date. Use the YYYY-MM-DD format.', () => {
      if (value instanceof Temporal.PlainDate) return value
      if (!CALENDAR_DATE.test(value)) throw new RangeError('Expected YYYY-MM-DD')
      return Temporal.PlainDate.from(value)
    })
  }

  static toZonedDateTime(value: InstantInput, timeZone = 'UTC'): Temporal.ZonedDateTime {
    DateUtils.assertValidTimeZone(timeZone)
    return DateUtils.toInstant(value).toZonedDateTimeISO(timeZone)
  }

  static toDate(value: InstantInput): Date {
    return new Date(DateUtils.toTimestamp(value))
  }

  /** Epoch milliseconds. */
  static toTimestamp(value: InstantInput): number {
    return DateUtils.toInstant(value).epochMilliseconds
  }

  static toIso(value: InstantInput): string {
    return DateUtils.toInstant(value).toString({ smallestUnit: 'millisecond' })
  }

  static format(value: InstantInput, options: DateFormatOptions = {}): string {
    const { locale = 'en-US', timeZone = 'UTC', ...intlOptions } = options
    const formatOptions: Intl.DateTimeFormatOptions =
      Object.keys(intlOptions).length > 0 ? intlOptions : { dateStyle: 'medium', timeStyle: 'medium' }
    const zoned = DateUtils.toZonedDateTime(value, timeZone)

    return guard('DATE_INVALID_FORMAT', 'Invalid date format options or locale.', () =>
      zoned.toLocaleString(locale, formatOptions)
    )
  }

  static isAfter(value: InstantInput, other: InstantInput): boolean {
    return Temporal.Instant.compare(DateUtils.toInstant(value), DateUtils.toInstant(other)) > 0
  }

  static isBefore(value: InstantInput, other: InstantInput): boolean {
    return Temporal.Instant.compare(DateUtils.toInstant(value), DateUtils.toInstant(other)) < 0
  }

  /**
   * Adds calendar days. Also accepts a `YYYY-MM-DD` string, returning `YYYY-MM-DD`.
   * `timeZone` defines the local day used across daylight-saving changes.
   */
  static addDays<T extends DateInput>(value: T, days: number, timeZone = 'UTC'): SameKind<T> {
    DateUtils.assertValidTimeZone(timeZone)

    return guard('DATE_INVALID_DURATION', 'Invalid number of days. Provide an integer.', () => {
      if (typeof value === 'string' && CALENDAR_DATE.test(value)) {
        return DateUtils.toCalendarDate(value).add({ days }).toString() as SameKind<T>
      }

      if (value instanceof Temporal.PlainDate) return value.add({ days }) as SameKind<T>

      const result = DateUtils.toZonedDateTime(value as InstantInput, timeZone).add({ days })
      return DateUtils.sameKind(value, result.toInstant())
    })
  }

  static subtractDays<T extends DateInput>(value: T, days: number, timeZone = 'UTC'): SameKind<T> {
    return DateUtils.addDays(value, -days, timeZone)
  }

  /** Adds exact elapsed time: 24 hours is always 24 hours. */
  static addTime<T extends InstantInput>(value: T, duration: ElapsedTime): SameKind<T> {
    return guard('DATE_INVALID_DURATION', 'Invalid duration. Use integers with the same sign.', () =>
      DateUtils.sameKind(value, DateUtils.toInstant(value).add(duration))
    )
  }

  static subtractTime<T extends InstantInput>(value: T, duration: ElapsedTime): SameKind<T> {
    return guard('DATE_INVALID_DURATION', 'Invalid duration. Use integers with the same sign.', () =>
      DateUtils.sameKind(value, DateUtils.toInstant(value).subtract(duration))
    )
  }

  static isValidTimeZone(timeZone: string): boolean {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format()
      return true
    } catch {
      return false
    }
  }

  private static sameKind<T>(original: T, instant: Temporal.Instant): SameKind<T> {
    if (original instanceof Date) return DateUtils.toDate(instant) as SameKind<T>
    if (typeof original === 'string') return DateUtils.toIso(instant) as SameKind<T>
    return instant as SameKind<T>
  }

  private static assertValidTimeZone(timeZone: string): void {
    if (!DateUtils.isValidTimeZone(timeZone)) {
      throw new ApiBadRequestException({
        message: `Invalid timezone provided to DateUtils: ${timeZone}`,
        metadata: { code: 'DATE_INVALID_TIME_ZONE' }
      })
    }
  }
}

/** Turns native errors into `ApiBadRequestException`, keeping the ones already converted. */
const guard = <T>(code: string, message: string, operation: () => T): T => {
  try {
    return operation()
  } catch (cause) {
    if (cause instanceof ApiBadRequestException) throw cause
    throw new ApiBadRequestException({ message, metadata: { code, cause } })
  }
}

type InstantInput = Date | string | Temporal.Instant
type CalendarDateInput = string | Temporal.PlainDate
type DateInput = InstantInput | Temporal.PlainDate
type SameKind<T> = T extends Date
  ? Date
  : T extends string
    ? string
    : T extends Temporal.PlainDate
      ? Temporal.PlainDate
      : Temporal.Instant
type ElapsedTime = {
  hours?: number
  minutes?: number
  seconds?: number
  milliseconds?: number
  microseconds?: number
  nanoseconds?: number
}
type DateFormatOptions = OmitProperties<Intl.DateTimeFormatOptions, 'timeZone'> & {
  locale?: Intl.LocalesArgument
  timeZone?: string
}
