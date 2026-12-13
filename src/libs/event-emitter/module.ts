import { Module } from '@nestjs/common'
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter'

import { IInProcessEventEmitterAdapter } from './adapter'
import { InProcessEventEmitterService } from './service'

@Module({
  imports: [EventEmitterModule.forRoot()],
  providers: [
    {
      provide: IInProcessEventEmitterAdapter,
      useFactory: (event: EventEmitter2) => new InProcessEventEmitterService(event),
      inject: [EventEmitter2]
    }
  ],
  exports: [IInProcessEventEmitterAdapter]
})
export class InProcessEventEmitterLibModule {}
