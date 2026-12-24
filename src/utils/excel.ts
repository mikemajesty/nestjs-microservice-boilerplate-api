/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/utils/excel.md
 */
import type { CellObject, Row } from 'write-excel-file/node'
import writeXlsxFile from 'write-excel-file/node'

import { ApiBadRequestException } from './exception'
import type { OmitProperties } from './types'

export class ExcelUtils {
  private static readonly MAX_SYNC_LIMIT = 10000

  static getExcelBuffer = async (
    { data, sheetName }: GenerateExcelV2DataInput,
    configList: GenerateExcelV2ConfigInput[]
  ): Promise<Buffer> => {
    if (data.length > this.MAX_SYNC_LIMIT) {
      throw new ApiBadRequestException({
        message: `limit: ${this.MAX_SYNC_LIMIT} was reached`,
        metadata: { code: 'EXCEL_GENERATION_LIMIT_REACHED' }
      })
    }

    const HEADER_ROW: Row = configList.map((l) => ({ value: l.header }))

    const DATA_ROWS: Row[] = Array.from({ length: data.length })

    for (let i = 0; i < data.length; i++) {
      const line = data[`${i}`]
      const row = Array.from({ length: configList.length })

      for (let j = 0; j < configList.length; j++) {
        const config = configList[`${j}`]
        row[`${j}`] = {
          value: line[config.property],
          type: config.type,
          ...config.config
        }
      }

      DATA_ROWS[`${i}`] = row as Row
    }

    const buffer = writeXlsxFile([HEADER_ROW, ...DATA_ROWS], {
      sheet: sheetName || 'Sheet 1'
    })

    return buffer.toBuffer()
  }
}

type GenerateExcelV2ConfigInput = {
  property: string
  header: string
  type: StringConstructor | DateConstructor | NumberConstructor | BooleanConstructor
  config?: OmitProperties<CellObject, 'value' | 'type'>
}

type GenerateExcelV2DataInput = {
  data: { [key: string]: string | number | Date | boolean }[]
  sheetName?: string
}
