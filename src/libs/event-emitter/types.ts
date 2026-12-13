export type InProcessEventEmitterInput<T> = { event: string; payload: T }
export type InProcessEventEmitterOutput = boolean

export enum InProcessEventNameEnum {
  SEND_EMAIL = 'send-email'
}
