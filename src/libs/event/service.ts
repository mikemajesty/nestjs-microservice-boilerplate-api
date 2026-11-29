/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/event.md
 */
import { Injectable } from '@nestjs/common'

import { IEventAdapter } from './adapter'
import { EmitEventInput, EmitEventOutput, EventEmitter } from './types'

@Injectable()
export class EventService implements IEventAdapter {
  constructor(private eventEmitter: EventEmitter) {}

  emit<T>({ event, payload }: EmitEventInput<T>): EmitEventOutput {
    const eventEmitter = this.eventEmitter.emit(event, payload)

    return eventEmitter
  }
}
