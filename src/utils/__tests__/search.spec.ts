import { SearchHttpSchema } from '../search'

describe('SearchHttpSchema', () => {
  test('parses multiple fields and alternatives', () => {
    expect(SearchHttpSchema.parse('name: john,email:john@example.com')).toEqual({
      name: 'john',
      email: 'john@example.com'
    })

    expect(SearchHttpSchema.parse('breed:siamese|persian,age:2')).toEqual({
      breed: ['siamese', 'persian'],
      age: '2'
    })
  })

  test('keeps the last value when a field is repeated', () => {
    expect(SearchHttpSchema.parse('name:first,name:last')).toEqual({ name: 'last' })
  })

  test.each(['name:first,invalid', 'name:first,age:', 'name:first|   ', 'name:first:second'])(
    'rejects malformed search syntax: %s',
    (search) => {
      expect(() => SearchHttpSchema.parse(search)).toThrow()
    }
  )

  test('returns null when the search parameter is omitted', () => {
    expect(SearchHttpSchema.parse(undefined)).toBeNull()
  })
})
