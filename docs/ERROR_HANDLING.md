# Centralized API errors and logging

## Common API error contract

Every failed API response uses this envelope, including legacy route branches normalized by \`withApiHandler\`:

\`\`\`json
{
  "success": false,
  "error": {
    "code": "INTERNAL_ERROR",
    "message": "Une erreur interne est survenue.",
    "requestId": "..."
  }
}
\`\`\`

The HTTP status remains the route's status. The request ID is returned in both the JSON envelope and the \`X-Request-Id\` header. Existing safe non-error metadata such as the zero-credit balance is retained where needed.

## Classification

The immutable catalogue in \`lib/apiErrors.js\` owns public codes, HTTP status, fixed French messages and severity. Supabase/PostgREST, Stripe, Replicate, network, timeout, 429, payload-size and unknown errors are normalized. Internal exception messages and causes are never serialized to clients.

The compatibility boundary maps legacy \`{ error: string }\` responses to the common envelope. It uses explicit legacy codes where available, HTTP status otherwise, and route context to distinguish Stripe from Replicate 502 responses.

## Logging and redaction

\`lib/logger.js\` emits bounded JSON records. Sensitive keys (credentials, tokens, personal/payment fields, URLs and image/data payloads) are omitted or redacted; common secret formats are redacted inside free text. Routes and shared auth/rate-limit helpers use the logger rather than writing raw provider messages to console output.

Log only event names, request IDs, route/method, error codes, error class names and safe provider status metadata. Do not log request bodies, authorization headers, raw provider payloads, image bytes, payment objects, or raw exception messages. Redaction is defense in depth, not permission to log secrets.

## Frontend compatibility

The generation result page reads both the common structured envelope and legacy string errors during rollout. Successful response payloads are unchanged. This PR does not alter credit, payment, generation or rate-limit transaction semantics.

## Verification scope

Unit tests cover catalogue invariants, safe serialization, provider/timeout classification, legacy HTTP response normalization, route-aware provider mapping and sensitive-data redaction. Integration tests against live Supabase, Stripe and Replicate remain separate deployment/staging checks.
