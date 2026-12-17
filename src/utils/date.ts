/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/date.md
 */
import { ApiInternalServerException } from './exception'

export class DateUtils {
  static currentInstant(): Temporal.Instant {
    return Temporal.Now.instant()
  }

  static currentDate(): Date {
    return this.toDate(this.currentInstant())
  }

  static toInstant(value: InstantInput): Temporal.Instant {
    try {
      if (value instanceof Temporal.Instant) return value

      if (value instanceof Date) {
        const epochMilliseconds = value.getTime()
        if (!Number.isFinite(epochMilliseconds)) throw new RangeError('Invalid Date')
        return Temporal.Instant.fromEpochMilliseconds(epochMilliseconds)
      }

      return Temporal.Instant.from(value)
    } catch (cause) {
      throw new ApiInternalServerException({
        message: 'Invalid instant. Provide a valid Date or an ISO timestamp with a UTC offset.',
        metadata: { code: 'DATE_INVALID_INSTANT', cause }
      })
    }
  }

  static toPlainDate(value: PlainDateInput): Temporal.PlainDate {
    try {
      return value instanceof Temporal.PlainDate ? value : Temporal.PlainDate.from(value)
    } catch (cause) {
      throw new ApiInternalServerException({
        message: 'Invalid calendar date. Provide a valid ISO date such as 2026-12-17.',
        metadata: { code: 'DATE_INVALID_PLAIN_DATE', cause }
      })
    }
  }

  static toZonedDateTime(value: InstantInput, timeZone = 'UTC'): Temporal.ZonedDateTime {
    this.assertValidTimeZone(timeZone)
    return this.toInstant(value).toZonedDateTimeISO(timeZone)
  }

  static toDate(value: InstantInput): Date {
    const date = new Date(this.toInstant(value).epochMilliseconds)
    if (Number.isNaN(date.getTime())) {
      throw new ApiInternalServerException({
        message: 'Instant is outside the JavaScript Date range.',
        metadata: { code: 'DATE_OUT_OF_RANGE' }
      })
    }
    return date
  }

  static toEpochMilliseconds(value: InstantInput): number {
    return this.toInstant(value).epochMilliseconds
  }

  static toISOString(value: InstantInput): string {
    return this.toInstant(value).toString({ smallestUnit: 'millisecond' })
  }

  static format(value: InstantInput, options: DateFormatOptions = {}): string {
    const { locale = 'en-US', timeZone = 'UTC', ...intlOptions } = options
    const formatOptions: Intl.DateTimeFormatOptions =
      Object.keys(intlOptions).length > 0 ? intlOptions : { dateStyle: 'medium', timeStyle: 'medium' }

    return this.toZonedDateTime(value, timeZone).toLocaleString(locale, formatOptions)
  }

  static isAfter(value: InstantInput, other: InstantInput): boolean {
    return Temporal.Instant.compare(this.toInstant(value), this.toInstant(other)) > 0
  }

  static isBefore(value: InstantInput, other: InstantInput): boolean {
    return Temporal.Instant.compare(this.toInstant(value), this.toInstant(other)) < 0
  }

  static addElapsedTime(value: InstantInput, duration: ElapsedTime): Temporal.Instant {
    return this.toInstant(value).add(duration)
  }

  static subtractElapsedTime(value: InstantInput, duration: ElapsedTime): Temporal.Instant {
    return this.toInstant(value).subtract(duration)
  }

  static addCalendarDays(value: InstantInput, days: number, timeZone = 'UTC'): Temporal.Instant {
    return this.toZonedDateTime(value, timeZone).add({ days }).toInstant()
  }

  static subtractCalendarDays(value: InstantInput, days: number, timeZone = 'UTC'): Temporal.Instant {
    return this.toZonedDateTime(value, timeZone).subtract({ days }).toInstant()
  }

  static isValidTimeZone(timeZone: string): boolean {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format()
      return true
    } catch {
      return false
    }
  }

  private static assertValidTimeZone(timeZone: string): void {
    if (!this.isValidTimeZone(timeZone)) {
      throw new ApiInternalServerException({
        message: `Invalid timezone provided to DateUtils: ${timeZone}`,
        metadata: { code: 'DATE_INVALID_TIME_ZONE' }
      })
    }
  }
}

type InstantInput = Date | string | Temporal.Instant
type PlainDateInput = string | Temporal.PlainDate
type ElapsedTime = {
  hours?: number
  minutes?: number
  seconds?: number
  milliseconds?: number
  microseconds?: number
  nanoseconds?: number
}
type DateFormatOptions = Omit<Intl.DateTimeFormatOptions, 'timeZone'> & {
  locale?: Intl.LocalesArgument
  timeZone?: string
}
