/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/collection.md
 */
import { CollectionException, CollectionUtils } from '../collection'
import { SortEnum } from '../sort'

type Item = { id: number; value?: number | string | null }

describe(CollectionUtils.name, () => {
  const items: Item[] = [
    { id: 1, value: 10 },
    { id: 2 },
    { id: 3, value: '30' },
    { id: 4, value: null },
    { id: 5, value: -5 }
  ]
  const empty = [null, undefined, []] as const

  describe('groupBy', () => {
    test('when items share a key, should group them in order', () => {
      const result = CollectionUtils.groupBy(
        [
          { t: 'a', n: 1 },
          { t: 'b', n: 2 },
          { t: 'a', n: 3 }
        ],
        't'
      )

      expect([...result]).toEqual([
        [
          'a',
          [
            { t: 'a', n: 1 },
            { t: 'a', n: 3 }
          ]
        ],
        ['b', [{ t: 'b', n: 2 }]]
      ])
    })

    test.each(empty)('when input is %j, should return an empty map', (input) => {
      expect(CollectionUtils.groupBy<Item, 'id'>(input, 'id').size).toBe(0)
    })
  })

  describe('maxBy and minBy', () => {
    test('when some values are missing, should ignore them', () => {
      expect(CollectionUtils.maxBy(items, 'value')).toBe(items[2])
      expect(CollectionUtils.minBy(items, 'value')).toBe(items[4])
    })

    test('when there is a tie, should return the first item', () => {
      const tied: Item[] = [
        { id: 1, value: 1 },
        { id: 2, value: 1 }
      ]

      expect(CollectionUtils.maxBy(tied, 'value')).toBe(tied[0])
      expect(CollectionUtils.minBy(tied, 'value')).toBe(tied[0])
    })

    test.each([...empty, [{ id: 1 }, { id: 2, value: null }]])('when input is %j, should return null', (input) => {
      expect(CollectionUtils.maxBy<Item>(input, 'value')).toBeNull()
      expect(CollectionUtils.minBy<Item>(input, 'value')).toBeNull()
    })

    test('when a value is invalid, should throw with its index', () => {
      const invalid: Item[] = [{ id: 1 }, { id: 2, value: 'abc' }]

      expect(() => CollectionUtils.maxBy(invalid, 'value')).toThrow('Property "value" at index 1 must be numeric')
      expect(() => CollectionUtils.minBy(invalid, 'value')).toThrow(CollectionException)
    })
  })

  describe('max, min and sum', () => {
    test('when values are numbers and numeric strings, should calculate them', () => {
      const values = [2, '10', -3]

      expect(CollectionUtils.max(values)).toBe(10)
      expect(CollectionUtils.min(values)).toBe(-3)
      expect(CollectionUtils.sum(values)).toBe(9)
    })

    test.each(empty)('when input is %j, should return the empty result', (input) => {
      expect(CollectionUtils.max(input)).toBeNull()
      expect(CollectionUtils.min(input)).toBeNull()
      expect(CollectionUtils.sum(input)).toBe(0)
    })

    test.each(['abc', '', '  ', NaN, Infinity])('when a value is %p, should throw', (value) => {
      for (const operation of [CollectionUtils.max, CollectionUtils.min, CollectionUtils.sum]) {
        expect(() => operation([1, value])).toThrow('Value at index 1 must be numeric')
        expect(() => operation([value])).toThrow(CollectionException)
      }
    })
  })

  describe('sumBy', () => {
    test('when some values are missing, should ignore them', () => {
      expect(CollectionUtils.sumBy(items, 'value')).toBe(35)
    })

    test.each([...empty, [{ id: 1 }]])('when input is %j, should return 0', (input) => {
      expect(CollectionUtils.sumBy<Item>(input, 'value')).toBe(0)
    })

    test('when a value is invalid, should throw', () => {
      expect(() => CollectionUtils.sumBy<Item>([{ id: 1, value: NaN }], 'value')).toThrow(CollectionException)
    })
  })

  describe('hasDuplicates', () => {
    test('when values repeat, should return true', () => {
      expect(CollectionUtils.hasDuplicates([1, 2, 1])).toBe(true)
    })

    test('when objects are equal but not the same reference, should return false', () => {
      expect(CollectionUtils.hasDuplicates([{ id: 1 }, { id: 1 }])).toBe(false)
    })

    test.each(empty)('when input is %j, should return false', (input) => {
      expect(CollectionUtils.hasDuplicates(input)).toBe(false)
    })
  })

  describe('chunk', () => {
    test('when the division is not exact, should keep the remainder', () => {
      expect(CollectionUtils.chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    })

    test.each(empty)('when input is %j, should return an empty array', (input) => {
      expect(CollectionUtils.chunk(input, 2)).toEqual([])
    })

    test.each([0, -1, 1.5, NaN, Infinity])('when size is %p, should throw', (size) => {
      expect(() => CollectionUtils.chunk([1], size)).toThrow('Size must be a positive integer')
    })
  })

  describe('sortBy', () => {
    type Row = { v?: string | number | Date | null }
    const sort = (values: Row['v'][], ...args: [SortEnum?, Parameters<typeof CollectionUtils.sortBy>[3]?]) =>
      CollectionUtils.sortBy<Row>(
        values.map((v) => ({ v })),
        'v',
        ...args
      ).map(({ v }) => v)

    test('when sorting numbers, should respect the direction without mutating the input', () => {
      const input = [{ v: 2 }, { v: 3 }, { v: 1 }, { v: 2 }]

      expect(CollectionUtils.sortBy(input, 'v').map(({ v }) => v)).toEqual([1, 2, 2, 3])
      expect(CollectionUtils.sortBy(input, 'v', SortEnum.desc).map(({ v }) => v)).toEqual([3, 2, 2, 1])
      expect(input.map(({ v }) => v)).toEqual([2, 3, 1, 2])
    })

    test('when sorting dates, should order them by time', () => {
      const old = new Date('2020-01-01')
      const recent = new Date('2026-01-01')

      expect(sort([recent, old])).toEqual([old, recent])
    })

    test('when a locale is given, should use it to compare strings', () => {
      expect(sort(['z', 'ä'], SortEnum.asc, { locale: 'de' })).toEqual(['ä', 'z'])
      expect(sort(['z', 'ä'], SortEnum.asc, { locale: 'sv' })).toEqual(['z', 'ä'])
    })

    test.each([SortEnum.asc, SortEnum.desc])('when direction is %s, should keep nulls where requested', (direction) => {
      expect(sort([null, 1, undefined], direction)).toEqual([1, null, undefined])
      expect(sort([1, null], direction, { nulls: 'first' })).toEqual([null, 1])
    })

    test.each(empty)('when input is %j, should return an empty array', (input) => {
      expect(CollectionUtils.sortBy<Row>(input, 'v')).toEqual([])
    })

    test.each([
      [[1, 'a'], 'mixed types: expected number, got string at index 1'],
      [[new Date('x')], 'is an invalid Date'],
      [[NaN], 'is NaN'],
      [[true], 'must be sortable']
    ])('when values are %p, should throw', (values, message) => {
      expect(() => sort(values as Row['v'][])).toThrow(message)
    })
  })

  describe('isEmpty', () => {
    test.each(empty)('when input is %j, should return true', (input) => {
      expect(CollectionUtils.isEmpty(input)).toBe(true)
    })

    test('when there are items, should return false', () => {
      expect(CollectionUtils.isEmpty([0])).toBe(false)
    })
  })
})
