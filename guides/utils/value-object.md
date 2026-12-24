# Entity

Base entity foundation that provides essential functionality for all domain entities, including validation, soft delete, ID generation, and object conversion. This is the **core building block** for the entire domain layer and **the home of all business rules**.

## Why in Utils?

Even though this is **core domain functionality**, it's located in utils because it provides **shared infrastructure** that all entities across different modules need. Think of it as **foundational tooling** rather than business logic - it's the common foundation that enables clean entity implementation throughout the application.

## Business Rules Central Hub

**CRITICAL**: Every business rule that involves **state changes** or **state comparisons** must be implemented in the entity, never in services or usecases. The entity is the **guardian of business logic** and domain invariants.

### ✅ Business Logic BELONGS in Entity:

- **State validation** (can user perform action?)
- **State transitions** (pending → confirmed → shipped)
- **Business rule enforcement** (user cannot delete own account if admin)
- **Domain calculations** (order total, user age, etc.)
- **Conditional logic** (based on entity state)

### ❌ Business Logic NEVER in Service/UseCase:

- Services only **orchestrate** entities and external calls
- UseCases only **coordinate** between repositories and entities
- No domain logic in application layer

## Essential Integration Pattern

Every domain entity **must extend** BaseEntity to ensure consistency and access to core functionality:

```typescript
// Entity contains ALL business logic and rules
export class UserEntity extends BaseEntity<UserEntityProps>() {
  constructor(entity: UserEntityProps) {
    super(userEntitySchema)
    this.validate(entity)
    this.ensureID()
  }

  // ✅ Domain rules and state changes belong HERE
  updateEmail(newEmail: string): UserEntity {
    // Business rule: cannot change email if user is deleted
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException('cannotUpdateDeletedUser')
    }

    // Business rule: email cannot be same as current
    if (this.email === newEmail) {
      throw new ApiUnprocessableEntityException('emailAlreadyCurrent')
    }

    return this.merge({ email: newEmail })
  }

  makeAdmin(): UserEntity {
    // Business rule: only active users can become admin
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException('cannotPromoteDeletedUser')
    }

    // Business rule: already admin check
    if (this.role === 'admin') {
      throw new ApiUnprocessableEntityException('userAlreadyAdmin')
    }

    return this.merge({ role: 'admin' })
  }

  canDelete(): boolean {
    // Business rule: admins cannot delete themselves
    return this.toData().role !== 'admin'
  }

  requestDeletion(): UserEntity {
    // Business rule enforcement
    if (!this.canDelete()) {
      throw new ApiUnprocessableEntityException('adminCannotSelfDelete')
    }

    return this.deactivate()
  }
}

type UserEntityProps = {
  id: string
  name: string
  email: string
  role: 'user' | 'admin'
  createdAt: Date
  updatedAt?: Date
  deletedAt?: Date
}

const userEntitySchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  email: z.string().email(),
  role: z.enum(['user', 'admin']),
  createdAt: z.date(),
  updatedAt: z.date().optional(),
  deletedAt: z.date().nullable().optional()
})
```

## Child Entities and Value Objects

Not everything inside an aggregate is an entity. Before adding a child, decide what it is:

| Concept            | Has identity (`id`)? | Lifecycle (`createdAt`, `deletedAt`)? | Extends           |
| ------------------ | -------------------- | ------------------------------------- | ----------------- |
| **Aggregate root** | Yes                  | Yes                                   | `BaseEntity`      |
| **Child entity**   | Yes                  | Yes                                   | `BaseEntity`      |
| **Value Object**   | No                   | No                                    | `BaseValueObject` |

A **child entity** is part of the aggregate and is only reachable through the root. A **Value Object** has no identity and is compared by value; see the Value Object guide.

### Child entities are plain objects in the aggregate

The repository returns the **aggregate root as an instance**. Child entities come back as **plain objects** (the parsed schema output), not class instances. This is a deliberate decision: hydrating children automatically would require a key-to-constructor map, recursion, and array handling in every repository, which is not worth the complexity.

Convention:

| Source                                        | Type                                                              |
| --------------------------------------------- | ----------------------------------------------------------------- |
| Root (`findById`, `findOneWithRelation`)      | **instance** (`UserEntity`)                                       |
| Child (`user.password`)                       | **plain** (`UserPassword`, the `InferSchema` of the child schema) |
| After `new UserPasswordEntity(user.password)` | **instance**                                                      |
| After `setInChildEntity(...)`                 | **instance** (mutates the existing child)                         |

Because children are typed as plain, the compiler stops you from calling a child method on unhydrated data:

```typescript
// ❌ does not compile: 'verifyPassword' does not exist on the plain type
await user.password.verifyPassword(plain)

// ✅ reconstruct explicitly when behavior is needed
const passwordEntity = new UserPasswordEntity(user.password)
await passwordEntity.verifyPassword(plain)
```

### Writing to a child

To **replace** an entire child, use `set` and pass an instance (not a plain object, or the prototype is lost):

```typescript
user.set('password', new UserPasswordEntity({ ... }))
```

To **mutate a single property** of an existing child, use `setInChildEntity`:

```typescript
user.setInChildEntity('password', 'password', hashedPassword)
```

`setInChildEntity` only touches one property and re-validates the whole aggregate through the schema. It does not hydrate the child; it mutates the plain object in place.

### Reading a child

Direct read is fine inside the aggregate:

```typescript
this.password // plain
```

From outside the aggregate, prefer delegating to a root method that enforces the rules:

```typescript
// UserEntity
async verifyPassword(plain: string): Promise<void> {
  if (!this.password) {
    throw new ApiUnprocessableEntityException({
      message: 'Password not available',
      metadata: { code: 'PASSWORD_NOT_AVAILABLE' }
    })
  }
  await new UserPasswordEntity(this.password).verifyPassword(plain)
}

// UseCase
await user.verifyPassword(input.password)
```

The usecase does not need to know that `user.password` exists, that it is hashed, or where it lives.

## toData() - Critical for Data Flow

The `toData()` method is **essential** for converting entities back to plain objects. It re-parses the instance through the schema and strips internal fields such as `_schema`, so the result is safe to persist, serialize, or publish. Because it re-parses, schema transforms run again on every call: keep transforms idempotent (`trim`, `toLowerCase` are fine; "append a prefix" is not).

### Repository Layer

```typescript
export class UserRepository implements IUserRepository {
  async save(user: UserEntity): Promise<void> {
    // Convert entity to plain object for database persistence
    const userData = user.toData()
    await this.model.create(userData)
  }

  async update(user: UserEntity): Promise<void> {
    const userData = user.toData()
    await this.model.findByIdAndUpdate(user.id, userData)
  }

  async findById(id: string): Promise<UserEntity | null> {
    const data = await this.model.findById(id)
    if (!data) return null

    // The repository returns the aggregate root as an instance.
    // Child entities inside it remain plain objects.
    return new UserEntity(data)
  }
}
```

### UseCase Layer - Orchestration Only

```typescript
export class GetUserUsecase implements IUsecase {
  async execute(input: GetUserInput): Promise<GetUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    // Entity handles all business logic
    if (user.isDeleted()) {
      throw new ApiNotFoundException('userNotFound')
    }

    return { user: user.toData() }
  }
}

export class UpdateUserUsecase implements IUsecase {
  async execute(input: UpdateUserInput): Promise<UpdateUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    // All business rules happen in entity methods, never via merge() in the usecase
    user.updateProfile(input.updates)

    await this.userRepository.save(user)

    return { user: user.toData() }
  }
}
```

### API Response Serialization

```typescript
export class UserController {
  @Get(':id')
  async getUser(@Param('id') id: string): Promise<UserResponse> {
    const result = await this.getUserUsecase.execute({ userId: id })

    // toData() already called in usecase
    return {
      success: true,
      data: result.user // Already plain object from usecase
    }
  }

  @Post(':id/promote')
  async promoteUser(@Param('id') id: string): Promise<UserResponse> {
    const result = await this.promoteUserUsecase.execute({ userId: id })

    return {
      success: true,
      data: result.user // Plain object for API response
    }
  }
}
```

### Event Publishing

```typescript
export class PromoteUserUsecase implements IUsecase {
  async execute(input: PromoteUserInput): Promise<PromoteUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    // Business logic handled by entity
    user.makeAdmin()

    await this.userRepository.save(user)

    // Publish event with plain object data
    await this.eventBus.publish('user.promoted', {
      userId: user.id,
      userData: user.toData() // Plain object for event payload
    })

    return { user: user.toData() }
  }
}
```

## Core Method Usage Examples

### isActive() / isDeleted() - Status Checking

```typescript
export class GetUserProfileUsecase implements IUsecase {
  async execute(input: GetUserProfileInput): Promise<GetUserProfileOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    // Entity handles business logic for status checking
    if (user.isDeleted()) {
      throw new ApiNotFoundException('userNotFound', {
        operation: 'GetUserProfileUsecase.execute',
        details: [{ userId: input.userId, reason: 'User has been deactivated' }]
      })
    }

    return { user: user.toData() }
  }
}

export class ListActiveUsersUsecase implements IUsecase {
  async execute(): Promise<ListActiveUsersOutput> {
    const users = await this.userRepository.findAll()
    const activeUsers = users.filter((user) => user.isActive())

    return {
      users: activeUsers.map((user) => user.toData())
    }
  }
}
```

### activate() / deactivate() - Soft Delete

`deactivate()` sets `deletedAt` and calls `touch()`, which bumps `updatedAt`. `activate()` clears `deletedAt` and calls `touch()` as well.

```typescript
export class DeactivateUserUsecase implements IUsecase {
  async execute(input: DeactivateUserInput): Promise<DeactivateUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    user.deactivate()
    await this.userRepository.save(user)

    // Publish deactivation event
    await this.eventBus.publish('user.deactivated', {
      userId: user.id,
      deactivatedAt: user.deletedAt
    })

    return { user: user.toData() }
  }
}

export class ReactivateUserUsecase implements IUsecase {
  async execute(input: ReactivateUserInput): Promise<ReactivateUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    user.activate()
    await this.userRepository.save(user)

    return { user: user.toData() }
  }
}
```

### ensureID() - ID Generation

`ensureID()` runs after `validate()`. If `id` is already set, it does nothing; otherwise it generates a UUID v4. The schema must accept an empty or missing `id` for `createNew` to work, or the id must be generated before validation.

```typescript
export class UserEntity extends BaseEntity<UserEntityProps>() {
  constructor(entity: UserEntityProps) {
    super(userEntitySchema)
    this.validate(entity)
    this.ensureID() // Generates a UUID v4 when id is empty
  }

  static createNew(userData: OmitProperties<UserEntityProps, 'id' | 'createdAt'>): UserEntity {
    return new UserEntity({
      ...userData,
      id: '', // Will be generated by ensureID(); schema must allow an empty string
      createdAt: new Date()
    })
  }
}

// Usage in service
export class UserService {
  async createUser(input: CreateUserInput): Promise<UserEntity> {
    const user = UserEntity.createNew({
      name: input.name,
      email: input.email,
      role: 'user'
    })

    return await this.userRepository.save(user)
  }
}
```

### clone() - Entity Duplication

`clone()` returns a new instance with the same data. Combine it with a domain method when the duplication carries rules; avoid calling `merge()` directly from a service.

```typescript
export class UserService {
  async duplicateUserAsTemplate(userId: string, newEmail: string): Promise<UserEntity> {
    const originalUser = await this.userRepository.findById(userId)

    if (!originalUser) {
      throw new ApiNotFoundException('userNotFound')
    }

    // Clone the user, then apply the domain rule for changing the email
    const clonedUser = originalUser.clone()

    return await this.userRepository.save(clonedUser.updateEmail(newEmail))
  }
}
```

### merge() - Mutable In-Place Update

`merge()` is a **primitive of the base class**, not a public API for services. It mutates the entity in place (via `validate`) and returns `this`. Use it **inside entity methods** to apply a change after the rules have been checked. Never call `merge()` or `validate()` from a service or usecase: that bypasses the domain rules.

```typescript
// ✅ merge() used inside the entity, after the rules
export class UserEntity extends BaseEntity<UserEntityProps>() {
  promoteToAdmin(): UserEntity {
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException('cannotPromoteDeletedUser')
    }
    if (this.role === 'admin') {
      throw new ApiUnprocessableEntityException('userAlreadyAdmin')
    }
    return this.merge({ role: 'admin' })
  }
}

// ✅ usecase only orchestrates
export class PromoteUserUsecase implements IUsecase {
  async execute(input: PromoteUserInput): Promise<PromoteUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    user.promoteToAdmin()

    await this.userRepository.save(user)

    await this.eventBus.publish('user.promoted', {
      userId: user.id,
      newRole: 'admin'
    })

    return { user: user.toData() }
  }
}
```

### nameOf() - Type-Safe Field Access

`nameOf` turns a string literal into a typed key. Its value is catching typos at compile time when a field name would otherwise be a loose string.

```typescript
export class UserService {
  async validateEmailUnique(email: string, excludeUserId?: string): Promise<boolean> {
    // Type-safe field reference: a typo in 'email' is a compile error
    const emailField = UserEntity.nameOf('email')

    const existingUser = await this.userRepository.findByField(emailField, email)

    if (!existingUser) return true
    if (excludeUserId && existingUser.id === excludeUserId) return true

    return false
  }
}
```

## Complete Entity Example

```typescript
export class OrderEntity extends BaseEntity<OrderEntityProps>() {
  constructor(entity: OrderEntityProps) {
    super(orderEntitySchema)
    this.validate(entity)
    this.ensureID()
  }

  // Domain methods using base functionality
  cancel(): OrderEntity {
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException('cannotCancelDeletedOrder')
    }

    return this.merge({
      status: 'cancelled',
      cancelledAt: new Date()
    })
  }

  complete(): OrderEntity {
    if (this.isDeleted()) {
      throw new ApiUnprocessableEntityException('cannotCompleteDeletedOrder')
    }

    return this.merge({
      status: 'completed',
      completedAt: new Date()
    })
  }

  addItem(item: OrderItem): OrderEntity {
    const currentItems = this.toData().items || []
    return this.merge({
      items: [...currentItems, item],
      total: this.calculateTotal([...currentItems, item])
    })
  }

  // Usage in repository
  toDbFormat(): DbOrderData {
    const orderData = this.toData()
    return {
      ...orderData,
      _id: orderData.id // Map to MongoDB _id if needed
    }
  }
}
```

## Benefits of BaseEntity Architecture

### Consistency Across Entities

- **Standard interface** for all domain entities
- **Unified validation** using Zod schemas
- **Consistent ID management** across all entities
- **Standard soft delete** behavior

### Data Flow Optimization

- **toData()** ensures clean serialization for APIs, databases, events, and strips internal fields such as `_schema`
- **In-place updates** with merge() are confined to entity methods, preventing accidental mutations from outside
- **Validation** ensures data integrity at entity level
- **Type safety** with nameOf() prevents field name typos

### Developer Experience

- **Familiar patterns** across all entities in the codebase
- **Built-in functionality** reduces boilerplate in entity classes
- **Type-safe operations** with full TypeScript support
- **Clear separation** between domain logic and infrastructure concerns

## Domain Events

BaseEntity natively supports domain events, allowing entities to publish relevant events whenever a significant state change occurs. This enables integration between contexts, traceability, and the implementation of reactive patterns (DDD, Event Sourcing, etc).

### What are Domain Events?

A domain event is an asynchronous notification that represents a meaningful state change in an aggregate (entity or root). It captures something that has happened in the domain that other parts of the system may be interested in, such as "UserPromoted", "OrderCompleted", etc. Domain events are not direct actions—they are facts about the past, emitted after the aggregate's state has changed and committed.

**A domain event is:**

- An async message/fact about a state change in the aggregate (e.g., user promoted, order shipped)
- Used to decouple business logic and enable eventual consistency, integration, or side effects
- Emitted only after the aggregate's invariants and rules have been enforced

**A domain event is NOT:**

- A direct command to perform an external action (e.g., send email, call payment API)
- An infrastructure or application event (e.g., log entry, HTTP request, notification)
- A technical event unrelated to business meaning

For example, sending an email or calling an external service is not a domain event, but you may have a domain event like `UserPromoted` and then, in a separate handler, trigger the email or integration as a reaction to that event.

### How to use

**Adding an event** (`addEvent` only enqueues; it does not publish):

```typescript
user.addEvent({
  name: 'UserPromoted',
  payload: { userId: user.id, promotedAt: new Date() }
})
```

**Retrieving events:**

```typescript
const events = user.getEvents()
```

**Releasing (consuming) events** (`releaseEvents` returns the events and clears the queue):

```typescript
const events = user.releaseEvents()
for (const event of events) {
  await eventBus.publish(event.name, event.payload)
}
```

### Best Practices

- Emit events only for relevant business changes (e.g., status, promotions, deletions, etc).
- Always consume and clear events after publishing them, using `releaseEvents()`.
- Publish **after** the aggregate is persisted, so consumers never see an event for a state that was not saved.
- Use clear and standardized names for events (`UserPromoted`, `OrderCancelled`, etc).
- Include in the payload only the data necessary for the consumer context.
- Do not use events for internal entity logic, only for integration/communication.

### Complete Example

```typescript
export class PromoteUserUsecase implements IUsecase {
  async execute(input: PromoteUserInput): Promise<PromoteUserOutput> {
    const user = await this.userRepository.findById(input.userId)

    if (!user) {
      throw new ApiNotFoundException('userNotFound')
    }

    user.promoteToAdmin()
    user.addEvent({
      name: 'UserPromoted',
      payload: { userId: user.id, promotedAt: new Date() }
    })

    await this.userRepository.save(user)

    // Publish and clear events after persisting
    for (const event of user.releaseEvents()) {
      await this.eventBus.publish(event.name, event.payload)
    }

    return { user: user.toData() }
  }
}
```

---

### Production Benefits

- **Automatic ID generation** prevents missing identifiers
- **Soft delete** preserves data integrity and audit trails
- **Validation** catches data issues at the entity level
- **Clean serialization** prevents circular references and unwanted fields
