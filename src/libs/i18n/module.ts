import * as path from 'node:path'

import { Module } from '@nestjs/common'
import { AcceptLanguageResolver, I18nModule, QueryResolver } from 'nestjs-i18n'

import { II18nAdapter } from './adapter'
import { I18nService } from './service'

const typesOutputPath = path.join(process.cwd(), 'src/libs/i18n/languages/i18n.generated.ts')
const loaderPathOption = path.join(__dirname, 'languages')
@Module({
  imports: [
    I18nModule.forRoot({
      fallbackLanguage: 'en',
      typesOutputPath,
      loaderOptions: {
        path: loaderPathOption,
        watch: false
      },
      resolvers: [{ use: QueryResolver, options: ['lang'] }, AcceptLanguageResolver]
    })
  ],
  providers: [
    {
      provide: II18nAdapter,
      useClass: I18nService
    }
  ],
  exports: [II18nAdapter]
})
export class I18nLibModule {}
