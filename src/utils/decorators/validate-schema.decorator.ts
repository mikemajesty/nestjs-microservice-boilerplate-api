/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/validate-schema.md
 */

import { ApiBadRequestException } from '../exception'
import type { BaseZodType, ZodExceptionIssue } from '../schema'

/**
 * Validates method arguments using the provided Zod schemas.
 *
 * Each schema is applied to the method argument at the corresponding
 * index in the `schemas` array.
 *
 * For example, the first schema validates the first argument,
 * the second schema validates the second argument, and so on.
 *
 * The decorator performs the following operations:
 *
 * - Validates each method argument against its corresponding schema.
 * - Replaces each argument with the parsed and validated data.
 * - Removes properties whose values are `undefined` from the parsed data.
 * - Collects validation issues from all schemas before throwing an error.
 *
 * Arguments without a corresponding schema are left unchanged.
 * If a schema index exceeds the number of method arguments, that
 * schema is skipped.
 *
 * If one or more validation errors occur, an ApiBadRequestException
 * is thrown with the `VALIDATE_SCHEMA` error code.
 *
 * The exception message contains the validation paths and messages
 * from all collected issues. The exception metadata includes the
 * target class name and the complete list of validation issues.
 *
 * At least one schema must be provided when applying this decorator.
 * Otherwise, an ApiBadRequestException is thrown immediately.
 *
 * @param schemas - The Zod schemas used to validate method arguments,
 * ordered by their corresponding argument indexes.
 *
 * @throws ApiBadRequestException When no schemas are provided.
 * @throws ApiBadRequestException When one or more arguments fail validation.
 *
 * @example
 * // Validate the first argument using UserSchema.
 * @ValidateSchema(UserSchema)
 *
 * // Method:
 * // createUser(input: CreateUserInput)
 *
 * // The first argument is parsed and replaced with the validated data
 * // before the original method is executed.
 *
 * @example
 * // Validate multiple method arguments.
 * @ValidateSchema(UserSchema, PaginationSchema)
 *
 * // Method:
 * // findUsers(filter: UserFilter, pagination: PaginationInput)
 *
 * // UserSchema validates argument 0.
 * // PaginationSchema validates argument 1.
 *
 * @example
 * // When validation fails, all issues are collected and reported
 * // in a single ApiBadRequestException with code VALIDATE_SCHEMA.
 */
const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function ValidateSchema(...schemas: BaseZodType[]) {
  if (schemas?.length === 0 || !schemas) {
    throw new ApiBadRequestException({ message: 'At least one schema must be provided' })
  }

  return (target: object, propertyKey: string, descriptor: PropertyDescriptor) => {
    const originalMethod = descriptor.value

    descriptor.value = function (...args: unknown[]) {
      const errors: ZodExceptionIssue[] = []

      schemas.forEach((schema, index) => {
        if (index >= args.length) return

        try {
          const validatedData: unknown = schema.parse(args[index])
          if (!isPlainRecord(validatedData)) {
            args[index] = validatedData
            return
          }

          args[index] = Object.fromEntries(Object.entries(validatedData).filter(([, value]) => value !== undefined))
        } catch (error) {
          errors.push(...(error as { issues: ZodExceptionIssue[] }).issues)
        }
      })

      if (errors.length > 0) {
        const messages = errors.map((issue, index) => {
          const path = issue.path.length ? issue.path.join('.') : `input[${index}]`
          return `${path}: ${issue.message}`
        })

        throw new ApiBadRequestException({
          message: messages.join(', '),
          metadata: { operation: target.constructor.name, details: errors, code: 'VALIDATE_SCHEMA' }
        })
      }

      return originalMethod.apply(this, args)
    }
  }
}
