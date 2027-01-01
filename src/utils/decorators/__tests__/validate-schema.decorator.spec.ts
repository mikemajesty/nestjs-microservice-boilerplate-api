/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/decorators/validate-schema.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/tests/standards.md
 */
import { Schema } from '@/utils/schema'
import { TestUtils } from '@/utils/test'

import { ValidateSchema } from '../validate-schema.decorator'

describe(ValidateSchema.name, () => {
  test('when a schema throws a non-Zod error, should rethrow it', () => {
    const failure = TestUtils.thirdPartyError('unexpected')
    const schema = Schema.string().transform(() => {
      throw failure
    })

    class Input {
      @ValidateSchema(schema)
      execute(value: string) {
        return value
      }
    }

    expect(() => new Input().execute('a')).toThrow(failure)
  })

  test('when only the second argument is invalid, should report its index', () => {
    class Input {
      @ValidateSchema(Schema.string(), Schema.number())
      execute(first: string, second: unknown) {
        return [first, second]
      }
    }

    expect(() => new Input().execute('a', 'b')).toThrow('input[1]')
  })

  test('when no schema is provided, should throw', () => {
    expect(() => ValidateSchema()).toThrow('At least one schema must be provided')
  })

  test('when an object includes an undefined optional field, should keep removing that field', () => {
    class ObjectInput {
      @ValidateSchema(Schema.object({ optional: Schema.string().optional() }))
      execute(value: { optional?: string }): boolean {
        return Object.hasOwn(value, 'optional')
      }
    }

    expect(new ObjectInput().execute({ optional: undefined })).toBe(false)
  })

  test('when a primitive schema validates an argument, should preserve the parsed value', () => {
    class NumberInput {
      @ValidateSchema(Schema.number().int().positive())
      execute(value: number): number {
        return value
      }
    }

    expect(new NumberInput().execute(42)).toBe(42)
  })

  test('when an array schema validates an argument, should preserve the parsed array', () => {
    class ArrayInput {
      @ValidateSchema(Schema.array(Schema.string()))
      execute(value: string[]): string[] {
        return value
      }
    }

    expect(new ArrayInput().execute(['cache', 'redis'])).toEqual(['cache', 'redis'])
  })

  test('when a primitive argument does not match its schema, should throw a Zod error', async () => {
    class NumberInput {
      @ValidateSchema(Schema.number())
      execute(value: number): number {
        return value
      }
    }

    await TestUtils.expectZodError(
      () => new NumberInput().execute('not-a-number' as unknown as number),
      (issues) => expect(issues).toHaveLength(1)
    )
  })

  test('when validation fails, should identify the class and method as the operation', () => {
    class NumberInput {
      @ValidateSchema(Schema.number())
      execute(value: number): number {
        return value
      }
    }

    let thrown: unknown
    try {
      new NumberInput().execute('not-a-number' as unknown as number)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toMatchObject({
      operation: 'NumberInput.execute',
      metadata: { operation: 'NumberInput.execute' }
    })
  })
})
