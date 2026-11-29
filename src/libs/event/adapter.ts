import type { EmitEventInput, EmitEventOutput } from './types'

/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/event.md
 */
export abstract class IEventAdapter {
  abstract emit<T>(input: EmitEventInput<T>): EmitEventOutput
}
