import type { InProcessEventEmitterInput, InProcessEventEmitterOutput } from './types'

/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/event-emitter.md
 */
export abstract class IInProcessEventEmitterAdapter {
  abstract emit<T>(input: InProcessEventEmitterInput<T>): InProcessEventEmitterOutput
}
