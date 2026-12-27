/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/sort.md
 */

import type { $ZodRawIssue } from 'zod/v4/core'

import type { InferSchema } from './schema'
import { Schema } from './schema'

export enum SortEnum {
  asc = 1,
  desc = -1
}

export const SortHttpSchema = Schema.string()
  .optional()
  .refine((value) => !value || isValidSort(value), {
    error: (issue: $ZodRawIssue) => {
      return `Invalid format: "${String(issue.input)}"`
    },
    params: {
      key: 'sort',
      expected: 'property1:asc,property2:desc'
    }
  })
  .transform((sort) => {
    const sortEntries = (sort || 'createdAt:desc').split(',').map((s) => {
      const [field, order] = s.split(':')

      return [field.trim(), SortEnum[order.trim().toLowerCase() as keyof typeof SortEnum]] as const
    })

    if (!sortEntries.some(([field]) => field === 'createdAt')) {
      sortEntries.push(['createdAt', SortEnum.desc])
    }

    return Object.fromEntries(sortEntries)
  })

export const SortSchema = Schema.object({
  sort: Schema.record(Schema.string().trim().min(1), Schema.enum(SortEnum)).nullable().default({})
})

export type SortInput = InferSchema<typeof SortSchema>

const SORT_ITEM = /^\s*[a-zA-Z_$][\w$]*\s*:\s*(asc|desc)\s*$/i

const isValidSort = (value: string): boolean => value.split(',').every((item) => SORT_ITEM.test(item))
