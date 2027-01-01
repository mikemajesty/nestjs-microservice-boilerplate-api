# Email Service

## Problem

Sending emails in applications requires:

- Managing HTML templates manually with string concatenation
- Configuring SMTP connections everywhere you need to send email
- Duplicating sending logic across multiple use cases
- Coupling business logic to synchronous email sending

```typescript
// ❌ Without centralization
export class UserCreateUsecase {
  async execute(input: UserCreateInput) {
    const user = await this.userRepository.create(entity.toData())

    // 😱 Inline template, manual SMTP, blocking the response
    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port: 587,
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
    })

    await transporter.sendMail({
      from: 'noreply@app.com',
      to: user.email,
      subject: 'Welcome',
      html: `<html><body><p>Hi ${user.name},</p><p>Welcome!</p></body></html>`
    })

    return user // Response waits for email to be sent
  }
}
```

---

## Solution

The **EmailService** centralizes all email sending with:

- **Handlebars Templates** — Reusable `.handlebars` files
- **Event-Driven** — Emails are sent via events (doesn't block the response)
- **Centralized configuration** — SMTP via `SecretsModule`
- **Abstracted interface** — `IEmailAdapter` allows easy mocking in tests

**Flow:** `UseCase` → `InProcessEventEmitter` → `EmailService` → `Handlebars` → `SMTP`

---

## Template System

### 📁 Template Structure

```
src/infra/email/
├── adapter.ts
├── module.ts
├── service.ts
└── templates/
    ├── welcome.handlebars
    ├── reque-reset-password.handlebars
    └── reset-password.handlebars
```

### Template Example (`welcome.handlebars`)

```handlebars
<html>
  <head>
    <style>
      /* CSS customizado */
    </style>
  </head>
  <body>
    <p>Hi {{name}},</p>
    <p>Welcome to your new account</p>
  </body>
</html>
```

### Template com Link (`reque-reset-password.handlebars`)

```handlebars
<html>
  <body>
    <p>Hi {{name}},</p>
    <p>You requested to reset your password.</p>
    <p>Please, click the link below to reset your password</p>
    <a href='{{link}}'>Reset Password</a>
  </body>
</html>
```

### 🎯 Handlebars Benefits

| Benefit         | Description                                      |
| --------------- | ------------------------------------------------ |
| **Separation**  | HTML outside TypeScript code                     |
| **Reusability** | Same template in multiple places                 |
| **Variables**   | `{{name}}`, `{{link}}` automatically substituted |
| **Maintenance** | Designer can edit HTML without touching code     |

---

## How It Works

### 1️⃣ Emit Event (in Use Case)

```typescript
import { EmailSendInput } from '@/infra/email'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'

// Inside UserCreateUsecase, after the user is created. The event listener's
// async send is not awaited by this in-process emit call.
this.args.event.emit<EmailSendInput>({
  event: InProcessEventNameEnum.SEND_EMAIL,
  payload: {
    email: input.email,
    subject: 'Welcome',
    template: 'welcome',
    payload: { name: input.name }
  }
})
```

### 2️⃣ EmailService Processes the Event

```typescript
type EmailServiceArgs = {
  readonly secrets: ISecretsAdapter
  readonly logger: ILoggerAdapter
  readonly transporter: Transporter<SMTPTransport.SentMessageInfo>
}

@Injectable()
export class EmailService implements IEmailAdapter {
  private readonly args: EmailServiceArgs

  constructor(args: EmailServiceArgs) {
    this.args = args
  }

  async send(input: EmailSendInput): Promise<EmailSendOutput> {
    // 1. Reads template from filesystem
    const source = fs.readFileSync(path.join(__dirname, `/templates/${input.template}.handlebars`), 'utf8')

    // 2. Compiles with Handlebars
    const compiledTemplate = handlebars.compile(source)

    // 3. Builds options
    const options = () => ({
      from: this.args.secrets.EMAIL.FROM,
      to: input.email,
      subject: input.subject,
      html: compiledTemplate(input.payload) // Injects variables
    })

    // 4. Sends via nodemailer
    return new Promise((res, rej) => {
      this.args.transporter.sendMail(options(), (error, info) => {
        if (error) return rej(error)
        return res(info)
      })
    })
  }

  // 👇 This decorator listens to the event automatically
  @OnEvent(InProcessEventNameEnum.SEND_EMAIL)
  async handleSendEmailEvent(payload: EmailSendInput) {
    await this.send(payload)
    this.args.logger.info({ message: 'email sended successfully.' })
  }
}
```

---

## Event-Driven Architecture

```mermaid
sequenceDiagram
    participant Client
    participant UseCase
    participant InProcessEventEmitter
    participant EmailService
    participant SMTP

    Client->>UseCase: POST /users
    UseCase->>UseCase: Creates user in database
    UseCase->>InProcessEventEmitter: emit({ event, payload })
    UseCase-->>Client: 201 Created (immediate!)

    Note over InProcessEventEmitter,EmailService: Listener work is not awaited by emit()

    InProcessEventEmitter->>EmailService: @OnEvent(SEND_EMAIL)
    EmailService->>EmailService: Compiles template
    EmailService->>SMTP: sendMail()
    SMTP-->>EmailService: OK
    EmailService->>EmailService: logger.info()
```

### 🎯 Event-Driven Benefits

| Benefit           | Description                              |
| ----------------- | ---------------------------------------- |
| **Fast response** | Client doesn't wait for email to be sent |
| **Decoupling**    | Use case doesn't know email details      |
| **Non-blocking**  | The immediate response does not wait for the async email listener; this in-process event has no durable retry |
| **Testability**   | Can test use case without sending emails |

---

## Abstracted Interface

```typescript
// adapter.ts
export abstract class IEmailAdapter {
  abstract send(input: EmailSendInput): Promise<EmailSendOutput>
}

// EmailSendInput is inferred from EmailSendSchema in src/infra/email/types.ts.
// Its template is restricted to the registered template names and payload
// values are strings.

export type EmailSendOutput = SMTPTransport.SentMessageInfo
```

---

## SMTP Configuration

The module injects the already configured Transporter via factory:

```typescript
// module.ts
@Module({
  imports: [SecretsModule, LoggerModule],
  providers: [
    {
      provide: IEmailAdapter,
      useFactory: (secret: ISecretsAdapter, logger: ILoggerAdapter) => {
        const transporter = nodemailer.createTransport({
          host: secret.EMAIL.HOST,
          port: secret.EMAIL.PORT,
          auth: {
            user: secret.EMAIL.USER,
            pass: secret.EMAIL.PASS
          }
        })
        return new EmailService({ secrets: secret, logger, transporter })
      },
      inject: [ISecretsAdapter, ILoggerAdapter]
    }
  ],
  exports: [IEmailAdapter]
})
export class EmailModule {}
```

### Required Environment Variables

```env
EMAIL_HOST=smtp-mail.outlook.com
EMAIL_PORT=587
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-app-password
EMAIL_FROM=noreply@yourapp.com
```

---

## Where It's Used Today

### 1️⃣ User Creation

```typescript
// src/core/user/use-cases/user-create.ts
this.args.event.emit<EmailSendInput>({
  event: InProcessEventNameEnum.SEND_EMAIL,
  payload: {
    email: input.email,
    subject: 'Welcome',
    template: 'welcome',
    payload: { name: input.name }
  }
})
```

→ Sends **welcome** email to new user

### 2️⃣ Password Reset Request

```typescript
// src/core/reset-password/use-cases/reset-password-send-email.ts
this.args.event.emit<EmailSendInput>({
  event: InProcessEventNameEnum.SEND_EMAIL,
  payload: {
    email: user.email,
    subject: 'Reset password',
    template: 'reque-reset-password',
    payload: {
      name: user.name,
      link: `${this.args.secret.HOST}/api/v1/reset-password/${token}`
    }
  }
})
```

→ Sends **reset link** with token

### 3️⃣ Password Reset Confirmation

```typescript
// src/core/reset-password/use-cases/reset-password-confirm.ts
this.args.event.emit<EmailSendInput>({
  event: InProcessEventNameEnum.SEND_EMAIL,
  payload: {
    email: user.email,
    subject: 'Password changed',
    template: 'reset-password',
    payload: { name: user.name }
  }
})
```

→ Confirms that **password was changed**

---

## How to Add New Template

### 1️⃣ Create the `.handlebars` file

```handlebars
<!-- src/infra/email/templates/order-confirmation.handlebars -->
<html>
  <body>
    <h1>Order Confirmed! 🎉</h1>
    <p>Hi {{name}},</p>
    <p>Your order #{{orderId}} has been confirmed.</p>
    <p>Total: ${{total}}</p>
    <a href='{{trackingLink}}'>Track your order</a>
  </body>
</html>
```

### 2️⃣ Register the template name, then emit the event

```typescript
// Add 'order-confirmation' to EmailSendSchema's template list in src/infra/email/types.ts.
this.args.event.emit<EmailSendInput>({
  event: InProcessEventNameEnum.SEND_EMAIL,
  payload: {
    email: customer.email,
    subject: 'Order Confirmed! 🎉',
    template: 'order-confirmation',
    payload: {
      name: customer.name,
      orderId: order.id,
      total: order.total.toFixed(2),
      trackingLink: `${this.args.secret.HOST}/orders/${order.id}/track`
    }
  }
})
```

The registered schema template name must match the `.handlebars` file name.
The event listener handles the send, but `emit()` does not wait for async
listener completion.

---

## Tests

### Verifying event emission

```typescript
import { MockUtils, TestUtils } from '@/utils/test'
import { IInProcessEventEmitterAdapter, InProcessEventNameEnum } from '@/libs/event-emitter'

const mockEventAdapter = MockUtils.Mock<IInProcessEventEmitterAdapter>()

// In test, verify that event was emitted
expect(mockEventAdapter.emit).toHaveBeenCalledWith(
  TestUtils.objectContaining({
    event: InProcessEventNameEnum.SEND_EMAIL,
    payload: TestUtils.objectContaining<EmailSendInput>({
      email: 'user@test.com',
      template: 'welcome'
    })
  })
)
```

### Mocking IEmailAdapter directly

```typescript
import { IEmailAdapter } from '@/infra/email'
import type { EmailSendOutput } from '@/infra/email'

const mockEmailAdapter = MockUtils.Mock<IEmailAdapter>()
mockEmailAdapter.send = MockUtils.mockResolvedValue<EmailSendOutput>({ messageId: 'test-123' })
```

---

## Complete Flow

```mermaid
flowchart TB
    subgraph "Core Layer"
        UC1[UserCreateUsecase]
        UC2[ResetPasswordSendEmailUsecase]
        UC3[ResetPasswordConfirmUsecase]
    end

    subgraph "Event Layer"
        EV[InProcessEventEmitter]
        EN[InProcessEventNameEnum.SEND_EMAIL]
    end

    subgraph "Infra Layer"
        ES[EmailService]
        T1[welcome.handlebars]
        T2[reque-reset-password.handlebars]
        T3[reset-password.handlebars]
    end

    subgraph "External"
        SMTP[SMTP Server]
    end

    UC1 -->|emit| EV
    UC2 -->|emit| EV
    UC3 -->|emit| EV

    EV --> EN
    EN -->|@OnEvent| ES

    ES --> T1
    ES --> T2
    ES --> T3

    ES --> SMTP
```

---

## Related Links

- [Event Emitter](../libs/event-emitter.md) — In-process event used to trigger emails
- [Secrets](./secrets.md) — SMTP variables configuration
- [Logger](./logger.md) — Sent emails logging
