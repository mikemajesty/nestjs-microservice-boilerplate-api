import { Module } from '@nestjs/common'
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core'

import { RequestTimeoutInterceptor } from './request-timeout.interceptor'
import { TracingInterceptor } from './tracing.interceptor'

@Module({
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useFactory(reflector: Reflector) {
        return new RequestTimeoutInterceptor(reflector)
      },
      inject: [Reflector]
    },
    {
      provide: APP_INTERCEPTOR,
      useFactory() {
        return new TracingInterceptor()
      }
    }
  ]
})
export class InterceptorsModule {}
