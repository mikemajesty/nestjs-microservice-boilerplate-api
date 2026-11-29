import type { Algorithm} from 'jsonwebtoken';
import { decode, JwtPayload, sign, SignOptions, verify } from 'jsonwebtoken'
export { JwtPayload, SignOptions, decode as TokenDecode, sign as TokenSign, verify as TokenVerify }

export const TOKEN_ALGORITHM: Algorithm = 'HS256'

export type TokenSignInput = {
  secret?: string
  body: unknown
  options?: SignOptions
}

export type TokenSignOutput = {
  token: string
}

export type TokenVerifyInput = {
  secret?: string
  token: string
}

export type TokenDecodeInput = {
  token: string
}
