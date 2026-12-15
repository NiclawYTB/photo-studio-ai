# Centralized API errors and logging

## Modules
- `lib/apiErrors.js`: catalogue of stable codes, HTTP status, safe user messages and severity; `ApiError` and provider error normalization.
- `lib/logger.js`: structured JSON logs with timestamp, severity and recursive redaction of credential/data fields and common token patterns.
- `lib/apiHandler.js`: request ID propagation and final catch-all boundary for uncaught API exceptions.
- `lib/apiSecurity.js`: shared authentication and method-not-allowed responses.

## Error response
The shared serializer returns `{ success: false, error: { code, message, requestId } }`. Existing endpoint-specific responses are retained during migration to avoid breaking frontend components that read `data.error` as a string.

## Logging rules
Do not pass request bodies, authorization headers, raw provider payloads, image bytes, or payment objects to the logger. Log only safe event names, request IDs, route/method and error identifiers. The logger's redaction is defense in depth, not permission to log secrets.

## Provider classification
Stripe, Replicate, database and common network timeout failures are mapped to stable public codes. Unknown exceptions return only a generic internal error; the original message and cause are never serialized to the client.

## Limitations
This is an incremental migration: legacy endpoint-specific error bodies remain where frontend compatibility requires them, so the exact envelope is not yet universal. Provider retryability is not inferred for every SDK error shape. This layer does not implement retries or change payment/credit transactions.
