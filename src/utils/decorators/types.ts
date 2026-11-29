/**
 * Defines the supported search filter types.
 */
export enum SearchTypeEnum {
  /**
   * Performs a case-insensitive partial text match using a MongoDB regex.
   *
   * Supports a single value or an array of values.
   * When an array is provided, the results match any of the values.
   */
  like,

  /**
   * Performs an exact match against the specified field.
   *
   * Supports a single value or an array of values.
   * When an array is provided, the query uses MongoDB `$in`.
   */
  equal
}

/**
 * Defines a filter field that users are allowed to search by.
 *
 * The `name` represents the field name exposed to the user/frontend.
 * It must correspond to a key of T and must match the field name
 * provided in the search input.
 *
 * The `name` does not necessarily correspond to the actual MongoDB
 * field name. When they differ, use `map` to specify the database field.
 *
 * If `map` is not provided, `name` is used as the MongoDB field name.
 *
 * The `type` property defines how the filter is applied:
 *
 * - `SearchTypeEnum.equal`: Matches documents where the field equals
 *   the provided value. Arrays of values are matched using `$in`.
 * - `SearchTypeEnum.like`: Performs a case-insensitive partial match
 *   using a regular expression. Arrays of values are treated as
 *   alternative search terms.
 *
 * The optional `format` property specifies the expected value format
 * and is passed to `convertFilterValue` before the filter is applied.
 *
 * @example
 * // Expose "name" to the frontend, but filter by "fullName" in MongoDB.
 * {
 *   name: 'name',
 *   map: 'fullName',
 *   type: SearchTypeEnum.like,
 *   format: 'String'
 * }
 *
 * @example
 * // Filter directly by the MongoDB field "age".
 * {
 *   name: 'age',
 *   type: SearchTypeEnum.equal,
 *   format: 'Number'
 * }
 */
export type AllowedFilter<T> = {
  /**
   * The field name exposed to the user/frontend for filtering.
   * Must be a key of T.
   */
  name: keyof T

  /**
   * The type of filter to apply.
   *
   * `equal` performs an equality match.
   * `like` performs a case-insensitive partial match.
   */
  type: SearchTypeEnum

  /**
   * The actual MongoDB field name used for filtering when it differs
   * from the exposed field name.
   *
   * Defaults to `name` when omitted.
   */
  map?: string

  /**
   * The expected format of the filter value.
   * Used by `convertFilterValue` to convert the value before filtering.
   */
  format?: 'String' | 'Number' | 'Date' | 'DateIso' | 'Boolean' | 'ObjectId'
}
