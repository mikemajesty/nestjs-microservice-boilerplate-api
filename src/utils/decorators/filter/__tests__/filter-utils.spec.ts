/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { Types } from 'mongoose'

import type { AllowedFilter } from '../../types'
import { convertFilterValue,DatabaseConvertFilterException } from '../filter-utils'

type Format = AllowedFilter<unknown>['format']

const convert = (value: unknown, format?: Format) => convertFilterValue({ value: value as string, format })

describe(convertFilterValue.name, () => {
  test('when there is no format, should keep the value', () => {
    expect(convert('cat')).toBe('cat')
  })

  test('when the format is String, should convert the value to text', () => {
    expect(convert(10, 'String')).toBe('10')
  })

  test.each([
    ['10', 10],
    ['-1.5', -1.5],
    [0, 0]
  ])('when the number is %s, should return %s', (value, expected) => {
    expect(convert(value, 'Number')).toBe(expected)
  })

  test.each(['', '  ', 'abc', 'Infinity', true, null])('when the number is %p, should throw', (value) => {
    expect(() => convert(value, 'Number')).toThrow(DatabaseConvertFilterException)
  })

  test.each([
    ['true', true],
    ['false', false],
    [true, true],
    [false, false]
  ])('when the boolean is %p, should return %p', (value, expected) => {
    expect(convert(value, 'Boolean')).toBe(expected)
  })

  test.each(['', 'yes', '1', 1, null])('when the boolean is %p, should throw', (value) => {
    expect(() => convert(value, 'Boolean')).toThrow(DatabaseConvertFilterException)
  })

  test('when the format is Date, should return a Date', () => {
    expect(convert('2026-12-25', 'Date')).toEqual(new Date('2026-12-25T00:00:00.000Z'))
  })

  test('when the value is a Date, should return a copy', () => {
    const value = new Date('2026-12-25T10:00:00.000Z')
    const result = convert(value, 'Date')

    expect(result).toEqual(value)
    expect(result).not.toBe(value)
  })

  test('when the format is DateIso, should return an ISO string', () => {
    expect(convert('2026-12-25', 'DateIso')).toBe('2026-12-25T00:00:00.000Z')
  })

  test.each(['', 'abc', '2026-02-30', '2026-13-01', 123, null, new Date('invalid')])(
    'when the date is %p, should throw',
    (value) => {
      expect(() => convert(value, 'Date')).toThrow(DatabaseConvertFilterException)
    }
  )

  test('when the format is ObjectId, should return an ObjectId', () => {
    const id = new Types.ObjectId()
    const result = convert(id.toString(), 'ObjectId')

    expect(result).toBeInstanceOf(Types.ObjectId)
    expect(String(result)).toBe(id.toString())
  })

  test.each(['', '123', 'abcdefghijkl'])('when the objectId is %p, should throw', (value) => {
    expect(() => convert(value, 'ObjectId')).toThrow(DatabaseConvertFilterException)
  })

  test('when the date has a time, should keep it', () => {
    expect(convert('2026-12-25T10:30:00.000Z', 'DateIso')).toBe('2026-12-25T10:30:00.000Z')
  })

  test.each(['12/25/2026', 'December 25, 2026'])('when the date %s is not ISO, should throw', (value) => {
    expect(() => convert(value, 'Date')).toThrow(DatabaseConvertFilterException)
  })
})
