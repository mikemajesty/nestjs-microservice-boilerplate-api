/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/http.md
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/infra/standards.md
 */
import { Module } from '@nestjs/common'

import { ILoggerAdapter, LoggerModule } from '@/infra/logger'

import { ICircuitBreakerHttpEvents, IHttpAdapter } from './adapter'
import { CircuitBreakerHttpEvents } from './circuit-breaker-events'
import { HttpResilienceService } from './service'

@Module({
  imports: [LoggerModule],
  providers: [
    CircuitBreakerHttpEvents,
    { provide: ICircuitBreakerHttpEvents, useExisting: CircuitBreakerHttpEvents },
    {
      provide: IHttpAdapter,
      useFactory: (loggerService: ILoggerAdapter, circuitBreakerEvents: CircuitBreakerHttpEvents) => {
        return new HttpResilienceService({ loggerService, circuitBreakerEvents })
      },
      inject: [ILoggerAdapter, CircuitBreakerHttpEvents]
    }
  ],
  exports: [IHttpAdapter, ICircuitBreakerHttpEvents]
})
export class HttpModule {}
