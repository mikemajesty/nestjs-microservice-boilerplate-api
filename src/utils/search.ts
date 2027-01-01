/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/search.md
 */
import type { $ZodRawIssue } from 'zod/v4/core'

import type { InferSchema } from './schema'
import { Schema } from './schema'

export type SearchInput<T> = { search: T | Partial<T> | null }

export const SearchHttpSchema = Schema.string()
  .optional()
  .refine((value) => !value || isValidSearch(value), {
    error: (issue: $ZodRawIssue) => {
      return `Invalid format: "${String(issue.input)}"`
    },
    params: {
      key: 'search',
      expected: 'property:value1|value2'
    }
  })
  .transform((searchString) => {
    if (!searchString) return null

    const search: Record<string, unknown> = {}

    searchString.split(',').forEach((s) => {
      const [field, value] = s.split(':')
      const finalValue = value.split('|').map((v) => v.trim())

      search[field] = finalValue.length > 1 ? finalValue : value.trim()
    })

    return search
  })

export type SearchHttpSchemaInput = InferSchema<typeof SearchHttpSchema>

export const SearchSchema = Schema.object({
  search: Schema.record(Schema.string().trim(), Schema.number().or(Schema.string()).or(Schema.array(Schema.any())))
    .nullable()
    .default({})
})

const isValidSearch = (value: string): boolean => {
  return value.split(',').every((filter) => {
    const separatorIndex = filter.indexOf(':')
    if (separatorIndex === -1) return false

    const field = filter.slice(0, separatorIndex)
    const terms = filter.slice(separatorIndex + 1).split('|')

    return /^[a-zA-Z_$][\w$]*$/.test(field) && terms.every((term) => term.trim() !== '' && !term.includes(':'))
  })
}
