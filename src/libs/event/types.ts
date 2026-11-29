import { EventEmitter2 } from '@nestjs/event-emitter'
export { EventEmitter2 as EventEmitter }

export type EmitEventInput<T> = { event: string; payload: T }
export type EmitEventOutput = boolean

export enum EventNameEnum {
  SEND_EMAIL = 'send-email'
}
