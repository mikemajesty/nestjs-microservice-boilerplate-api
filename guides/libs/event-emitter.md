# In-Process Event Emitter

The `event-emitter` lib adapts NestJS `EventEmitter2` behind
`IInProcessEventEmitterAdapter`. Events are delivered in-process; this is not a
durable queue or a cross-service transport.

## Event Names

`InProcessEventNameEnum` currently declares the email event:

```typescript
// src/libs/event-emitter/types.ts
export enum InProcessEventNameEnum {
  SEND_EMAIL = 'send-email'
}
```

## Emit an Event

The adapter accepts one object containing the event name and payload. The
underlying `EventEmitter2.emit()` returns a boolean; it does not wait for an
async listener to finish.

```typescript
import { EmailSendInput } from '@/infra/email'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'

class Publisher {
  constructor(private readonly event: IInProcessEventEmitterAdapter) {}

  sendWelcomeEmail(email: string, name: string): void {
    this.event.emit<EmailSendInput>({
      event: InProcessEventNameEnum.SEND_EMAIL,
      payload: { email, subject: 'Welcome', template: 'welcome', payload: { name } }
    })
  }
}
```

## Listen to an Event

The email infra service listens with Nest's `@OnEvent` decorator:

```typescript
import { OnEvent } from '@nestjs/event-emitter'
import { EmailSendInput } from '@/infra/email'
import { InProcessEventNameEnum } from '@/libs/event-emitter'

class EmailService {
@OnEvent(InProcessEventNameEnum.SEND_EMAIL)
async handleSendEmailEvent(payload: EmailSendInput): Promise<void> {
  await this.send(payload)
}
}
```

The event emitter invokes the listener, but its `emit()` result does not report
the completion or failure of async listener work. Use a durable mechanism such
as the transactional outbox when delivery must survive process failure.

## Implementation

| File | Responsibility |
| --- | --- |
| [`adapter.ts`](../../src/libs/event-emitter/adapter.ts) | `IInProcessEventEmitterAdapter` contract |
| [`types.ts`](../../src/libs/event-emitter/types.ts) | Event input/output and current event name |
| [`service.ts`](../../src/libs/event-emitter/service.ts) | Calls `EventEmitter2.emit()` |
| [`module.ts`](../../src/libs/event-emitter/module.ts) | Registers the Nest event emitter and adapter |

See [Email](../infra/email.md) for the current event consumer and
[Transactional Outbox](../infra/transactional-outbox.md) for durable event
delivery.
