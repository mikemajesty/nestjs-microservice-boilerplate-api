import { Module } from '@nestjs/common'

import { InProcessEventEmitterLibModule } from './event-emitter'
import { I18nLibModule } from './i18n'
import { TokenLibModule } from './token'

@Module({
  imports: [TokenLibModule, InProcessEventEmitterLibModule, I18nLibModule],
  exports: [TokenLibModule, InProcessEventEmitterLibModule, I18nLibModule]
})
export class LibModule {}
