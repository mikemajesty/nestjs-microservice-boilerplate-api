/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/libs/token.md
 */
import { Injectable } from '@nestjs/common'

import { ISecretsAdapter } from '@/infra/secrets'
import { SecretsService } from '@/infra/secrets/service'
import { WithErrorOperation } from '@/utils/decorators'
import { ApiUnauthorizedException } from '@/utils/exception'

import { ITokenAdapter } from './adapter'
import {
  type JwtPayload,
  type SignOptions,
  TOKEN_ALGORITHM,
  TokenDecode,
  type TokenDecodeInput,
  TokenSign,
  type TokenSignInput,
  type TokenSignOutput,
  TokenVerify,
  type TokenVerifyInput
} from './types'

@Injectable()
@WithErrorOperation()
export class TokenService implements ITokenAdapter {
  constructor(private readonly secret: ISecretsAdapter) {}

  get refreshSecret(): string {
    return SecretsService.Token.JWT_REFRESH_SECRET_KEY
  }

  get refreshExpiration(): number {
    return SecretsService.Token.REFRESH_TOKEN_EXPIRATION
  }

  sign(input: TokenSignInput): TokenSignOutput {
    const token = TokenSign(input.body as JwtPayload, input.secret ?? this.secret.JWT_SECRET_KEY, {
      expiresIn: this.secret.TOKEN_EXPIRATION as SignOptions['expiresIn'],
      ...input.options,
      algorithm: TOKEN_ALGORITHM
    })

    return { token }
  }

  async verify<T>(input: TokenVerifyInput): Promise<T> {
    return new Promise((res, rej) => {
      TokenVerify(
        input.token,
        input.secret ?? this.secret.JWT_SECRET_KEY,
        { algorithms: [TOKEN_ALGORITHM] },
        (error, decoded) => {
          if (error)
            return rej(
              new ApiUnauthorizedException({
                message: error.message,
                metadata: { operation: `${this.constructor.name}.verify`, code: 'AUTH_TOKEN_INVALID' }
              })
            )

          res(decoded as T)
        }
      )
    })
  }

  decode<T>(input: TokenDecodeInput): T {
    return TokenDecode(input.token) as T
  }
}
