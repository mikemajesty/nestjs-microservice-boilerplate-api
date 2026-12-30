/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/date.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { DateUtils } from '../date'
import { ApiBadRequestException } from '../exception'

describe(DateUtils.name, () => {
  describe('current values', () => {
    test('when requesting the current instant, should return a Temporal.Instant', () => {
      expect(DateUtils.nowInstant()).toBeInstanceOf(Temporal.Instant)
    })

    test('when requesting the current Date, should return a JavaScript Date', () => {
      expect(DateUtils.now()).toBeInstanceOf(Date)
    })
  })

  describe('conversions', () => {
    test('when converting a Date or offset timestamp, should return the same instant', () => {
      const expected = Temporal.Instant.from('2026-03-08T02:30:45.678Z')

      expect(DateUtils.toInstant(new Date('2026-03-08T02:30:45.678Z'))).toEqual(expected)
      expect(DateUtils.toInstant('2026-03-08T02:30:45.678Z')).toEqual(expected)
    })

    test('when converting an instant to Date or epoch milliseconds, should preserve millisecond precision', () => {
      const instant = Temporal.Instant.from('2026-03-08T02:30:45.678Z')

      expect(DateUtils.toDate(instant)).toEqual(new Date('2026-03-08T02:30:45.678Z'))
      expect(DateUtils.toTimestamp(instant)).toBe(Date.parse('2026-03-08T02:30:45.678Z'))
    })

    test('when serializing an instant, should return a stable UTC ISO string', () => {
      expect(DateUtils.toIso('2026-03-08T02:30:45Z')).toBe('2026-03-08T02:30:45.000Z')
    })

    test('when parsing a calendar date, should preserve it without assigning a timezone', () => {
      expect(DateUtils.toCalendarDate('2026-03-08').toString()).toBe('2026-03-08')
    })

    test('when parsing an instant without an offset, should reject the ambiguous value', () => {
      expect(() => DateUtils.toInstant('2026-03-08T02:30:00')).toThrow(ApiBadRequestException)
    })
  })

  describe('timezone and formatting', () => {
    test('when converting an instant to a timezone, should keep the instant and expose local time', () => {
      const zoned = DateUtils.toZonedDateTime('2026-03-08T07:30:00Z', 'America/New_York')

      expect(zoned.timeZoneId).toBe('America/New_York')
      expect(zoned.hour).toBe(3)
      expect(zoned.toInstant().toString()).toBe('2026-03-08T07:30:00Z')
    })

    test('when formatting with a timezone, should use Intl options and that timezone', () => {
      const result = DateUtils.format('2026-03-08T07:30:00Z', {
        locale: 'en-US',
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      })

      expect(result).toBe('03/08/2026, 03:30')
    })

    test('when given an invalid timezone, should report it as invalid', () => {
      expect(DateUtils.isValidTimeZone('Not/AZone')).toBe(false)
      expect(() => DateUtils.toZonedDateTime(DateUtils.nowInstant(), 'Not/AZone')).toThrow(ApiBadRequestException)
    })
  })

  describe('comparisons and arithmetic', () => {
    test('when comparing instants, should compare exact time', () => {
      expect(DateUtils.isAfter('2026-03-08T12:00:00Z', '2026-03-08T11:59:59Z')).toBe(true)
      expect(DateUtils.isBefore('2026-03-08T11:59:59Z', '2026-03-08T12:00:00Z')).toBe(true)
      expect(DateUtils.isAfter('2026-03-08T12:00:00Z', '2026-03-08T12:00:00Z')).toBe(false)
    })

    test('when adding elapsed time, should add exact duration', () => {
      const before = Temporal.Instant.from('2026-03-07T12:00:00Z')

      expect(DateUtils.addTime(before, { hours: 24 }).toString()).toBe('2026-03-08T12:00:00Z')
      expect(DateUtils.subtractTime(before, { minutes: 30 }).toString()).toBe('2026-03-07T11:30:00Z')
    })

    test('when adding calendar days across a DST change, should preserve local time in the chosen timezone', () => {
      const beforeSpringForward = Temporal.Instant.from('2026-03-07T12:00:00Z')

      const addedInUtc = DateUtils.addDays(beforeSpringForward, 1)
      const addedInNewYork = DateUtils.addDays(beforeSpringForward, 1, 'America/New_York')
      const subtractedInNewYork = DateUtils.subtractDays(addedInNewYork, 1, 'America/New_York')

      expect(addedInUtc.toString()).toBe('2026-03-08T12:00:00Z')
      expect(addedInNewYork.toString()).toBe('2026-03-08T11:00:00Z')
      expect(subtractedInNewYork).toEqual(beforeSpringForward)
    })
  })

  describe('return kind and errors', () => {
    test('when adding days, should return the same kind of value', () => {
      expect(DateUtils.addDays(new Date('2026-03-07T12:00:00Z'), 1)).toEqual(new Date('2026-03-08T12:00:00Z'))
      expect(DateUtils.addDays('2026-03-07T12:00:00Z', 1)).toBe('2026-03-08T12:00:00.000Z')
      expect(DateUtils.addDays('2026-02-28', 1)).toBe('2026-03-01')
      expect(DateUtils.subtractDays(Temporal.PlainDate.from('2026-03-01'), 1).toString()).toBe('2026-02-28')
    })

    test('when adding time, should return the same kind of value', () => {
      expect(DateUtils.addTime(new Date('2026-03-07T12:00:00Z'), { hours: 1 })).toEqual(
        new Date('2026-03-07T13:00:00Z')
      )
      expect(DateUtils.subtractTime('2026-03-07T12:00:00Z', { minutes: 30 })).toBe('2026-03-07T11:30:00.000Z')
    })

    test('when a calendar date carries a time, should reject it', () => {
      expect(() => DateUtils.toCalendarDate('2026-03-08T23:00:00-03:00')).toThrow(ApiBadRequestException)
    })

    test('when an operation is invalid, should throw the application exception', () => {
      expect(() => DateUtils.addDays(new Date(), 1.5)).toThrow(ApiBadRequestException)
      expect(() => DateUtils.addTime(new Date(), { hours: 1, minutes: -1 })).toThrow(ApiBadRequestException)
      expect(() => DateUtils.format(new Date(), { dateStyle: 'short', year: 'numeric' })).toThrow(
        ApiBadRequestException
      )
    })

    test('when a method is passed as a callback, should keep working', () => {
      expect([new Date(0)].map(DateUtils.toIso)).toEqual(['1970-01-01T00:00:00.000Z'])
    })
  })

  describe('same kind in, same kind out', () => {
    test('when adding to a Date, ISO string, calendar date or PlainDate, should keep the kind', () => {
      expect(DateUtils.addDays(new Date('2026-03-07T12:00:00Z'), 1)).toEqual(new Date('2026-03-08T12:00:00Z'))
      expect(DateUtils.addDays('2026-03-07T12:00:00Z', 1)).toBe('2026-03-08T12:00:00.000Z')
      expect(DateUtils.addDays('2026-12-31', 1)).toBe('2027-01-01')
      expect(DateUtils.subtractDays(Temporal.PlainDate.from('2026-03-01'), 1).toString()).toBe('2026-02-28')
      expect(DateUtils.addTime(new Date('2026-03-07T12:00:00Z'), { hours: 1 })).toEqual(
        new Date('2026-03-07T13:00:00Z')
      )
      expect(DateUtils.subtractTime('2026-03-07T12:00:00Z', { minutes: 30 })).toBe('2026-03-07T11:30:00.000Z')
    })
  })

  describe('errors', () => {
    test.each([
      ['fractional days', () => DateUtils.addDays(new Date(), 1.5)],
      ['mixed signs', () => DateUtils.addTime(new Date(), { hours: 1, minutes: -1 })],
      ['mixed signs on subtract', () => DateUtils.subtractTime(new Date(), { hours: 1, minutes: -1 })],
      ['invalid Date', () => DateUtils.toDate(new Date('x'))],
      ['invalid format options', () => DateUtils.format(new Date(), { dateStyle: 'short', year: 'numeric' })],
      ['invalid locale', () => DateUtils.format(new Date(), { locale: '!' })],
      ['timestamp as calendar date', () => DateUtils.toCalendarDate('2026-12-17T23:00:00-03:00')],
      ['impossible calendar date', () => DateUtils.toCalendarDate('2026-02-30')],
      ['invalid timezone', () => DateUtils.addDays('2026-01-01', 1, 'Not/AZone')]
    ])('when given %s, should throw ApiBadRequestException', (_, operation) => {
      expect(operation).toThrow(ApiBadRequestException)
    })

    test('when methods are passed as callbacks, should keep working', () => {
      const { toIso } = DateUtils

      expect([new Date(0)].map(toIso)).toEqual(['1970-01-01T00:00:00.000Z'])
    })
  })
})
