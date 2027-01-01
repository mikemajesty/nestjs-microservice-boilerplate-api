# `@WithErrorOperation()`

`WithErrorOperation` is a class decorator. It wraps the class's instance
methods and adds `ClassName.methodName` as the error's `operation` when a method
throws or rejects. Existing operations are preserved. The decorator rethrows
`BaseException` instances by identity; if one is immutable, it may not be
possible to add a new operation. Other values that cannot receive an operation
(such as primitives or frozen third-party errors) are wrapped in
`ApiInternalServerException` with the original value as their cause.

```ts
import { Injectable } from '@nestjs/common'
import { WithErrorOperation } from '@/utils/decorators'

@Injectable()
@WithErrorOperation()
class UserRepository {
  async findById(id: string) {
    return this.repository.findOneByOrFail({ id })
  }
}
```

The resulting operation is `UserRepository.findById`. Apply the decorator to
the class, not to individual methods.

Do not apply `WithErrorOperation` to controllers. Wrapping controller handlers
interferes with Nest route discovery and can cause 404 or route-not-found
responses. Add it to the use case or provider behind the controller instead.

The operation is used for server-side error and request logging; it is not
currently part of the `ApiErrorType` response body.

## Mapping errors

Pass an optional `map` function when a class needs to translate an error type.
The decorator calls it once with the caught value, then adds the declaring
method's operation to the mapped error unless it already has an operation.

```ts
import { WithErrorOperation } from '@/utils/decorators'
import { ApiInternalServerException } from '@/utils/exception'

@WithErrorOperation({
  map: (error) => {
    return new ApiInternalServerException({
      message: error instanceof Error ? error.message : String(error),
      metadata: { cause: error }
    })
  }
})
class UserRepository {
  async findById(id: string) {
    return this.repository.findOneByOrFail({ id })
  }
}
```

The mapper is responsible for preserving the original cause when it creates a
new exception. If it returns a primitive or a non-`BaseException` value that
cannot receive an operation, the decorator wraps it in
`ApiInternalServerException`. A `BaseException` is kept by identity even when
immutable, as described above.
