# Centralized API errors and logging

## Shared modules
- `lib/apiErrors.js`: immutable catalogue of public error codes, HTTP statuses, safe French messages and severity. Provider/database/network exceptions are normalized without exposing their original message.
- `lib/logger.js`: JSON logs with timestamp, severity and recursive redaction for credentials, payment data, personal data, image payloads and common secret formats.
- `lib/apiHandler.js`: final exception boundary, request ID generation/propagation through `X-Request-Id`, and sanitized logging.
- `lib/apiSecurity.js`: shared Supabase authentication and method-not-allowed responses.

## Error response contract
The shared serializer returns:

```json
{
  "success": false,
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Une erreur interne est survenue.",
    "requestId": "..."
  }
}
```

The frontend polling page accepts both this envelope and legacy string-valued `error` responses while the route migration is completed. This compatibility adapter does not make the remaining routes uniform.

## Provider normalization
- Supabase/PostgREST SQLSTATE and PGRST errors map to `DATABASE_ERROR`.
- Stripe SDK error names/types map to `STRIPE_ERROR`.
- Replicate-named SDK exceptions map to `REPLICATE_ERROR`.
- Timeout/network aborts map to `SERVICE_UNAVAILABLE`; HTTP 429 maps to `RATE_LIMITED`.
- Unknown exceptions map to `INTERNAL_ERROR`.

Provider classification is intentionally conservative: routes should explicitly throw an `ApiError` when an SDK uses an unrecognized error shape. Never return or log raw provider messages.

## Logging requirements
Log only stable event names, request IDs, route names, HTTP methods, error codes and safe error class names. Never pass request bodies, authorization headers, raw provider payloads, image bytes, payment objects or raw exception messages. Redaction is defense in depth, not permission to log secrets.

## Compatibility and remaining work
Several routes still return legacy `{ error: string }` responses for handled validation/provider/database failures. Their consumers must be migrated before replacing those bodies with the shared envelope. Route-level integration tests and a full frontend call-site audit are still required. This layer does not implement retries or alter credit/payment transactions.
