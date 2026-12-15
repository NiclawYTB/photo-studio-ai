# Claude Code handoff — Supabase security verification

Use this checklist to complete the live-database portion of PR #1. The repository-only implementation is not proof that the deployed Supabase schema matches the migration assumptions.

## Mission

Review the current Supabase project schema and deployed SQL before recommending or applying any change. Do not guess table names, columns, function signatures, policies, or constraints. Do not print secrets or copy service-role keys into logs, source files, commits, or chat output.

## 1. Read the branch first

Review:
- `supabase/migrations/20261215010000_api_security.sql`
- `lib/apiSecurity.js`
- `lib/supabase.js`
- `pages/api/generate.js`
- `pages/api/credits/webhook.js`
- `docs/SECURITY_DEPLOYMENT.md`
- `docs/API_SECURITY_AUDIT.md`

Do not edit `main`. Work on `security/api-hardening` and preserve existing changes.

## 2. Inspect the live schema without exposing secrets

Verify from the actual Supabase project:
- `public.profiles.id` type and primary/unique key.
- `public.profiles.credits` type, nullability, default, and canonical use by the application.
- `public.processed_payments.session_id` type and unique/primary-key constraint.
- `public.generations.user_id` and `prediction_id` types and uniqueness constraints.
- RLS enabled state, policies, and table grants for `profiles`, `generations`, and `processed_payments`.
- Exact deployed definitions, argument names, return types, security mode, search path, and execute grants for `decrement_credit` and `add_credits`.

Report schema facts only; never output environment variable values, access tokens, connection strings, or secret keys.

## 3. Validate the new migration

Before applying, compare the migration assumptions against the live schema. If a mismatch exists, modify the migration to match the real schema rather than changing live data structures blindly.

Check:
- `consume_api_rate_limit` is callable only by `service_role`.
- `grant_credits_for_payment` is callable only by `service_role`.
- Both SECURITY DEFINER functions have a fixed safe search_path.
- The rate limiter increments atomically across concurrent requests and keeps one row per subject/action.
- Payment idempotency and profile credit increment occur in one transaction.
- A missing profile rolls back the processed-payment insert.
- Replaying the same Stripe session never grants credits twice.
- A failed grant remains retryable by Stripe.

Use a staging project first. Do not apply to production without a verified backup and explicit approval.

## 4. Verify legacy credit operations

Inspect the existing `decrement_credit` and `add_credits` definitions. Confirm:
- debit is a single atomic conditional update;
- concurrent calls cannot produce a negative balance;
- client roles cannot execute administrative credit RPCs;
- refunds cannot be forged by a client;
- only the server-side service-role client can perform privileged credit changes.

If any guarantee is missing, add a separate reviewed migration with tests. Do not replace these functions based on assumptions.

## 5. Add integration tests

Add tests using a disposable Supabase test project or isolated database:
- unauthenticated API request returns 401;
- invalid/expired JWT returns 401;
- one user cannot poll or update another user's generation;
- generation debit is atomic under concurrent requests;
- insufficient credits never produce a negative balance;
- duplicate and concurrent Stripe webhook delivery grants once;
- a database failure rolls back the payment marker and allows a retry;
- rate limits are shared across independent server instances;
- non-owned generation update never contacts Replicate.

Never use real customer data or production payment events in tests.

## 6. Run and report

Run:
- `npm test`
- `npm audit --omit=dev`
- `npm run build`
- Supabase migration validation and integration tests against staging.

Report exact commands, exit codes, test counts, migration status, and unresolved issues. Do not claim production verification if only placeholders or mocks were used.

## Required outcome

Either:
1. confirm the schema matches and provide evidence that the migration passes staging tests; or
2. commit the minimum safe schema-alignment changes and explain why they are necessary.

Do not merge PR #1. Leave it in draft until a human reviews the SQL and confirms the staging results.
