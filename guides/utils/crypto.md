# Cryptographic utilities

[`CryptoUtils`](../../src/utils/crypto.ts) currently exposes two operations:

```typescript
CryptoUtils.createHash('value') // SHA-256 digest encoded as hexadecimal
CryptoUtils.generateRandomBase64() // 16 cryptographically random bytes, Base64 encoded
CryptoUtils.generateRandomBase64(32) // 32 random bytes, Base64 encoded
```

`createHash` is a general SHA-256 digest, not a password-hashing function.
For passwords, use [`PasswordUtils`](../../src/utils/password.ts), which uses
bcrypt and provides `hash`, `compare`, and `isHash`. Do not store passwords
using `CryptoUtils.createHash`.

This utility does not currently provide encryption, key management, HMAC, or
other hash algorithms. Use a reviewed, purpose-built implementation if the
application needs those capabilities.
