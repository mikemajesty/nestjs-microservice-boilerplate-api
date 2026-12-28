import { Module } from '@nestjs/common'

import { InProcessEventEmitterLibModule } from './event-emitter'
import { I18nLibModule } from './i18n'
import { SessionLibModule } from './session'
import { TokenLibModule } from './token'

@Module({
  imports: [TokenLibModule, InProcessEventEmitterLibModule, I18nLibModule, SessionLibModule],
  exports: [TokenLibModule, InProcessEventEmitterLibModule, I18nLibModule, SessionLibModule]
})
export class LibModule {}
