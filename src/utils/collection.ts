/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/collection.md
 */
import { ApiInternalServerException } from './exception'
import { SortEnum } from './sort'

export class CollectionUtils {
  static groupBy<T, K extends keyof T>(arr: Maybe<readonly T[]>, key: K): Map<T[K], T[]> {
    return Map.groupBy(arr ?? [], (item) => item[key])
  }

  /**
   * Returns the item with the highest value for `key`.
   * Items whose value is `null` or `undefined` are ignored.
   * Returns `null` when no item has a value.
   */
  static maxBy<T>(arr: Maybe<readonly T[]>, key: KeysOfType<T, NumericInput>): T | null {
    return pickBy(arr, key, (candidate, current) => candidate > current)
  }

  /**
   * Returns the item with the lowest value for `key`.
   * Items whose value is `null` or `undefined` are ignored.
   * Returns `null` when no item has a value.
   */
  static minBy<T>(arr: Maybe<readonly T[]>, key: KeysOfType<T, NumericInput>): T | null {
    return pickBy(arr, key, (candidate, current) => candidate < current)
  }

  static max(arr: Maybe<readonly NumericInput[]>): number | null {
    if (!arr?.length) return null

    let max = toFiniteNumber(arr[0], 'Value at index 0')
    for (let i = 1; i < arr.length; i++) {
      const value = toFiniteNumber(arr[i], `Value at index ${i}`)
      if (value > max) max = value
    }

    return max
  }

  static min(arr: Maybe<readonly NumericInput[]>): number | null {
    if (!arr?.length) return null

    let min = toFiniteNumber(arr[0], 'Value at index 0')
    for (let i = 1; i < arr.length; i++) {
      const value = toFiniteNumber(arr[i], `Value at index ${i}`)
      if (value < min) min = value
    }

    return min
  }

  static sum(arr: Maybe<readonly NumericInput[]>): number {
    let total = 0

    for (const [i, value] of (arr ?? []).entries()) {
      total += toFiniteNumber(value, `Value at index ${i}`)
    }

    return total
  }

  /**
   * Sums the values of `key`.
   * Items whose value is `null` or `undefined` are ignored.
   * Returns `0` when no item has a value.
   */
  static sumBy<T>(arr: Maybe<readonly T[]>, key: KeysOfType<T, NumericInput>): number {
    const property = String(key)
    let total = 0

    for (const [i, item] of (arr ?? []).entries()) {
      const raw = item[key]
      if (raw === null || raw === undefined) continue

      total += toFiniteNumber(raw, `Property "${property}" at index ${i}`)
    }

    return total
  }

  static hasDuplicates<T>(arr: Maybe<readonly T[]>): boolean {
    return new Set(arr ?? []).size !== (arr?.length ?? 0)
  }

  static chunk<T>(arr: Maybe<readonly T[]>, size: number): T[][] {
    if (!Number.isInteger(size) || size <= 0) {
      throw new CollectionException({ message: 'Size must be a positive integer' })
    }

    const source = arr ?? []
    const chunks: T[][] = []

    for (let i = 0; i < source.length; i += size) {
      chunks.push(source.slice(i, i + size))
    }

    return chunks
  }

  static sortBy<T>(
    arr: Maybe<readonly T[]>,
    key: KeysOfType<T, SortableValue>,
    sort: SortEnum = SortEnum.asc,
    options: SortByOptions = {}
  ): T[] {
    const { nulls = 'last', locale } = options
    const property = String(key)
    const direction = sort === SortEnum.desc ? -1 : 1
    const collator = new Intl.Collator(locale)
    const source = arr ?? []

    const entries: SortByEntry<T>[] = []
    let expectedKind: SortableKind | null = null

    for (let i = 0; i < source.length; i++) {
      const item = source[i]
      const raw = item[key]

      if (raw === null || raw === undefined) {
        entries.push({ item, sortable: null })
        continue
      }

      const sortable = toSortable(raw, `Property "${property}" at index ${i}`)

      if (expectedKind === null) {
        expectedKind = sortable.kind
      } else if (sortable.kind !== expectedKind) {
        throw new CollectionException({
          message: `Property "${property}" has mixed types: expected ${expectedKind}, got ${sortable.kind} at index ${i}`
        })
      }

      entries.push({ item, sortable })
    }

    entries.sort((a, b) => {
      if (a.sortable === null || b.sortable === null) {
        if (a.sortable === b.sortable) return 0
        const aIsNull = a.sortable === null
        return aIsNull === (nulls === 'first') ? -1 : 1
      }

      return compareValues(a.sortable.value, b.sortable.value, collator) * direction
    })

    return entries.map(({ item }) => item)
  }

  static isEmpty<T>(arr: Maybe<readonly T[]>): boolean {
    return !arr?.length
  }
}

export type SortNulls = 'first' | 'last'

export type SortByOptions = {
  nulls?: SortNulls
  locale?: string | string[]
}

type Maybe<T> = T | null | undefined
type NumericInput = number | string
type SortableValue = string | number | Date
type SortableKind = 'string' | 'number' | 'date'

type KeysOfType<T, V> = {
  [K in keyof T]-?: T[K] extends Maybe<V> ? K : never
}[keyof T] &
  keyof T

type SortByEntry<T> = { item: T; sortable: { kind: SortableKind; value: string | number } | null }

export class CollectionException extends ApiInternalServerException {
  constructor({ message }: { message: string }) {
    super({ message })
  }
}

const toFiniteNumber = (value: unknown, label: string): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }

  throw new CollectionException({ message: `${label} must be numeric` })
}

const toSortable = (value: unknown, label: string): { kind: SortableKind; value: string | number } => {
  if (value instanceof Date) {
    const time = value.getTime()
    if (Number.isNaN(time)) throw new CollectionException({ message: `${label} is an invalid Date` })
    return { kind: 'date', value: time }
  }

  if (typeof value === 'number') {
    if (Number.isNaN(value)) throw new CollectionException({ message: `${label} is NaN` })
    return { kind: 'number', value }
  }

  if (typeof value === 'string') return { kind: 'string', value }

  throw new CollectionException({ message: `${label} must be sortable (string, number or Date)` })
}

const compareValues = (left: string | number, right: string | number, collator: Intl.Collator): number => {
  if (typeof left === 'string' && typeof right === 'string') return collator.compare(left, right)
  if (typeof left === 'number' && typeof right === 'number') {
    if (left === right) return 0
    return left < right ? -1 : 1
  }
  return 0
}

const pickBy = <T>(
  arr: Maybe<readonly T[]>,
  key: keyof T,
  isBetter: (candidate: number, current: number) => boolean
): T | null => {
  const property = String(key)
  let best: T | null = null
  let bestValue = 0

  for (const [i, item] of (arr ?? []).entries()) {
    const raw = item[key]
    if (raw === null || raw === undefined) continue

    const value = toFiniteNumber(raw, `Property "${property}" at index ${i}`)

    if (best === null || isBetter(value, bestValue)) {
      best = item
      bestValue = value
    }
  }

  return best
}
