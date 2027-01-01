/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/schema.md
 */
import { ZodMockSchema } from '@mikemajesty/zod-mock-schema'
import { z } from 'zod'

export const CreatedAtEntitySchema = z.date().optional()
export const UpdatedAtEntitySchema = z.date().optional()
export const DeletedAtEntitySchema = z.date().nullish()

export const Schema = {
  ...z,

  /**
   * Creates a mock data generator for the given schema.
   *
   * @example
   * const user = Schema.mock(UserEntitySchema).generate({ overrides: { name: 'John' } })
   *
   * @param schema - Zod schema used to generate the mock data.
   * @returns A mock generator bound to the schema.
   */
  mock: <T extends z.ZodType>(schema: T) => ZodMockSchema.create(schema),

  /**
   * Lifecycle date fields shared by every entity schema.
   *
   * - `createdAt` and `updatedAt`: optional dates.
   * - `deletedAt`: nullish date, used for soft delete.
   *
   * Attach it with `.extend`, so each entity does not redeclare the dates.
   *
   * @example
   * export const UserEntitySchema = Schema.object({
   *   id: Schema.uuid(),
   *   name: Schema.string()
   * }).extend(Schema.EntityFields)
   */
  EntityFields: {
    createdAt: CreatedAtEntitySchema,
    updatedAt: UpdatedAtEntitySchema,
    deletedAt: DeletedAtEntitySchema
  }
}

export type InferSchema<T extends z.ZodType> = z.infer<T>
export type InferSchemaInput<T extends z.ZodType> = z.input<T>

export type ZodExceptionIssue = z.core.$ZodIssue

export type { ZodType as BaseZodType, ZodError as ZodException } from 'zod'

export const toAssertionIssues = (issues: Pick<ZodExceptionIssue, 'message' | 'path'>[]) =>
  issues.map(({ message, path }) => ({ message, path: path[0] }))

export type ZodAssertionIssue = ReturnType<typeof toAssertionIssues>[number]
