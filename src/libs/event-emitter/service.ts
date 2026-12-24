/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/event.md
 */
import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'

import { WithErrorOperation } from '@/utils/decorators'

import { IInProcessEventEmitterAdapter } from './adapter'
import { InProcessEventEmitterInput, InProcessEventEmitterOutput } from './types'

@Injectable()
@WithErrorOperation()
export class InProcessEventEmitterService implements IInProcessEventEmitterAdapter {
  constructor(private eventEmitter: EventEmitter2) {}

  emit<T>({ event, payload }: InProcessEventEmitterInput<T>): InProcessEventEmitterOutput {
    const eventEmitter = this.eventEmitter.emit(event, payload)

    return eventEmitter
  }
}
