# HTTP status and retry constants

[`src/utils/http-status.ts`](../../src/utils/http-status.ts) centralizes
user-facing default messages and the transient failures used by the outbound
HTTP resilience policy.

## Default messages

`DefaultErrorMessage` maps selected HTTP status codes and network error codes
to messages. The exception filter uses a status mapping when one exists;
Axios error normalization also uses the `500` message as its final fallback.
Unmapped statuses are handled by the relevant exception formatter.

Add or change a mapping in the source constant rather than duplicating the
mapping at a call site. The current status messages include `401`, `403`,
`404`, `405`, `406`, `408`, `413`, `414`, `422`, `428`, `429`, `500`–`504`,
`507`, and `508`. Network message keys include `ECONNREFUSED`, `ETIMEDOUT`,
`ECONNRESET`, `ENOTFOUND`, `EHOSTUNREACH`, and `EAI_AGAIN`.

## Retry policy inputs

- `DEFAULT_RETRY_STATUS`: `408`, `429`, `500`, `502`, `503`, and `504`.
- `NETWORK_RETRY_CODES`: `ECONNABORTED`, `ETIMEDOUT`, `ECONNRESET`, and
  `ECONNREFUSED`.
- `CLIENT_TIMEOUT_CODES`: `ECONNABORTED` and `ETIMEDOUT`, used to classify
  client timeout errors.

The HTTP resilience service uses these defaults only when retry is enabled.
Retries remain opt-in per request; callers must account for duplicate side
effects before retrying non-idempotent operations. See
[HTTP retry behavior](../infra/http.md#retry-per-request) and
[Axios utilities](./axios.md).
