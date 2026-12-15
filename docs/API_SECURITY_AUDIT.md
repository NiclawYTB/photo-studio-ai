# API security audit — Phase 1 / PR #1

## Scope inspected

Repository snapshot: `main` at `cbc7a1201abece90e48a59268f650cc63edf12b7` (2026-12-15 audit).

Inspected the complete tracked file tree, all eight API route files in the current branch, the Supabase client module, the package manifest, README, generation prompt builder, and the frontend call sites relevant to authentication and generation polling.

API routes:
- `pages/api/generate.js`
- `pages/api/status.js`
- `pages/api/me.js`
- `pages/api/profile.js`
- `pages/api/generations/update.js`
- `pages/api/credits/buy.js`
- `pages/api/credits/webhook.js`
- `pages/api/credits/status.js`

No `AGENTS.md`, SQL migration, database schema, test suite, lockfile, or `.env.example` was present in the tracked tree. Database-side guarantees (RLS, constraints, RPC definitions, transaction semantics) therefore cannot be confirmed from this repository snapshot.

## Confirmed findings

| Severity | Finding | Evidence / impact |
| --- | --- | --- |
| Critical | Unauthenticated Replicate status lookup | `/api/status` accepted arbitrary prediction IDs and queried Replicate directly. |
| High | Cross-account prediction disclosure | The status route did not verify that requested prediction IDs belonged to the authenticated user. |
| High | Weak generation update validation | `/api/generations/update` accepted arbitrary image URLs and did not verify that an update matched an existing owned row. |
| High | Inconsistent authentication implementation | Private routes repeated token parsing and Supabase user lookup, with no shared error handling. |
| High | Sensitive provider errors returned to clients | Several routes returned raw Supabase, Stripe, or Replicate error messages. |
| High / unverified | Credit transaction and concurrency guarantees | Generation calls RPCs named `decrement_credit` and `add_credits`, but their SQL definitions are absent. |
| High / unverified | RLS and direct table access protections | No migrations or policies are included, so the effective database permissions cannot be verified. |
| Medium | Missing distributed rate limiting | No distributed limiter or configuration was found in the tracked application code. |
| Medium | Image validation gap | The generation route trusts the supplied data URL and does not validate its decoded bytes or actual format. |
| Medium | Webhook hardening gap | The webhook validates Stripe signatures, but metadata validation, payment-state/amount checks, and durable idempotency behavior need further verification. |
| Medium | No automated security regression tests | No test framework or test files are present in the repository snapshot. |

## Changes included in this work-in-progress branch

- Added `lib/apiSecurity.js` with shared Supabase token verification, consistent 401/503 handling, fail-closed distributed rate-limit enforcement, bounded bearer-token length, and `Cache-Control: private, no-store` on authenticated responses.
- Added `supabase/migrations/20261215010000_api_security.sql`: a PostgreSQL-backed fixed-window rate limiter and an atomic Stripe payment/idempotency RPC. Both are restricted to `service_role`.
- Applied centralized Supabase authentication and PostgreSQL rate limiting to `GET /api/me`, `POST /api/profile`, `POST /api/generate`, `GET /api/status`, `POST /api/generations/update`, `POST /api/credits/buy`, and `GET /api/credits/status`. The Stripe webhook authenticates via Stripe signature verification instead of a user bearer token.
- Secured `GET /api/status`: IDs are strictly validated, capped at 10, checked against rows owned by the authenticated user before contacting Replicate, Replicate response IDs must match, and unknown/non-owned IDs receive the same 404 response.
- Hardened `POST /api/generations/update`: strict input checks, HTTPS-only image URL validation restricted to `replicate.delivery`, ownership check before querying Replicate, exact output URL match against the owned prediction, and ownership-scoped update.
- Hardened `POST /api/generate`: JPEG data URL and binary signature validation, 10 MiB decoded-image limit, strict request keys/selections validation, sanitized provider errors, and refund/cancel attempts when generation persistence fails.
- Hardened Stripe checkout creation and webhook processing: server-derived pack prices, strict payload validation, account-bound Checkout Session, payment-status/currency/amount/metadata checks, bounded raw webhook body, and idempotent database credit grant. Added authenticated payment-status verification before the success page can claim credits were added.
- Updated `pages/success.js` to send the Supabase access token during status polling and to handle non-2xx/malformed status responses without breaking the generation flow.
- Upgraded Next.js from vulnerable 14.2.3 to patched 15.5.29 Maintenance LTS; official Next.js support policy lists 15.x security maintenance through 31 January 2027.
- Upgraded `@supabase/supabase-js` to 2.109.0 to include the auth-js path validation fix, and pinned Next.js's transitive PostCSS to 8.5.35 to address the high-severity source-map/path disclosure advisories.
- Added `.env.example` with empty placeholders, `.gitignore` rules for local secrets/build output, Node built-in validation tests, a GitHub Actions workflow for tests, production dependency audit requiring zero known advisories and production build, and a database deployment checklist in `docs/SECURITY_DEPLOYMENT.md`.
- Added tested shared input validators in `lib/apiValidation.cjs` for prediction IDs, JPEG signatures/size, generation selections, and Replicate output URLs.
- Provider/database details are logged server-side rather than returned in public API error messages.

## Not yet completed — do not treat this branch as production-ready

- Apply the new SQL migration to a staging Supabase project before deploying this branch; API routes deliberately return 503 if the distributed rate-limit RPC is unavailable. The migration now aborts if its payment table assumptions do not match.
- Verify the existing deployed SQL definitions for `decrement_credit` and `add_credits`, the profiles/generations RLS policies, and database constraints. These legacy definitions are not tracked in the repository, so their exact behavior remains unverified. The new migration preflight validates only the assumptions needed by its own Stripe credit-grant function; it cannot prove the legacy RPCs or existing RLS policies are correct.
- Confirm that `processed_payments.session_id` has a unique constraint/index and that `profiles.credits` is the canonical balance column expected by the new atomic payment RPC. The old webhook's duplicate-key handling strongly indicates the former, but the live schema must be checked before applying the migration.
- Add route-level integration tests for authentication, IDOR, webhook replay, and concurrent credit operations. The current 19 tests cover reusable policy/input validators and pure Stripe checkout validation; they do not execute API routes or PostgreSQL transactions.
- Validate SQL migration execution and concurrent behavior against a Supabase staging project.
- Confirm Replicate output URLs use the expected `replicate.delivery` hostname for the deployed model/account.
- Add startup-time environment validation and verify secret exposure against deployment settings.
- Successful GitHub Actions verification snapshot on `eb61f996a9bc08f59c76cb712207f351294c4bcb`: `npm test` 19/19, `npm audit --omit=dev` 0 vulnerabilities, and `npm run build` succeeded. CI uses placeholder Supabase configuration and does not prove live service connectivity. The project is JavaScript-only and has no typecheck script or separately configured linter. The Next.js build itself performs lint/type validity checks when configured.

## Verification status

This branch was edited through GitHub's API. GitHub Actions executes the Node tests, production dependency audit, and Next.js build; inspect the latest run for the final commit. No live Supabase migration, RLS audit, or integration test against Supabase/Replicate/Stripe has been executed. No claim of production readiness is made.

## Second review — PR #1 current head and dependent PR compatibility

### Additional code corrections in this review
- GET /api/status now verifies the returned Replicate prediction ID matches each requested ID before returning a status. Ownership rows are checked again in application code using both user_id and prediction_id.
- POST /api/generations/update now checks the selected row's owner and prediction ID in application code, then rejects a Replicate response whose ID differs from the requested prediction.
- Checkout pack lookup uses an own-property check and requires a string pack ID, preventing inherited object properties such as constructor or toString from being treated as packs.
- Stripe webhook validation now requires a completed checkout.session object, not just a matching amount/metadata payload.
- Authentication token parsing, verified Supabase user shape, rate-limit decisions, exact generation ownership, and Replicate response identity are reusable pure policy helpers with regression tests.
- The API security migration now uses a restricted SECURITY DEFINER search path (pg_catalog, auth, pg_temp), validates the exact single-column unique-index key rather than any included index column, requires profiles.id to be NOT NULL, restricts credits to integer types, and enables RLS/revokes client access on processed_payments.

### Dependent PR compatibility — static review only
- PR #2 (fix/reliable-credit-transactions) introduces reserve_generation_credit / refund_generation_credit and a credit_transactions ledger. Its pages/api/generate.js is based on main, not this branch, and replaces the current debit/refund flow. Do not merge its route file over this branch without preserving requireUser, the shared rate limit, strict image/selection validation and all ownership controls. Its SQL also assumes a real schema that remains unverified.
- PR #3 (refactor/centralized-errors-logging) is based on an older API-security commit. Its current lib/apiSecurity.js replacement omits enforceRateLimit, although the current PR #1 routes import it; a direct merge would break the API build/runtime contract and remove the shared rate limit. Rebase/reconcile the helper rather than replacing it. The PR #3 route wrappers also leave explicit string-shaped error responses in several paths, so the response contract is not yet uniform.
- PR #5 (security/stripe-hardening-clean) introduces a separate stripe_credit_payments ledger and apply_stripe_checkout / record_stripe_refund RPCs. It also contains a stale copy of 20261215010000_api_security.sql without the newer schema preflight and counter cap. Do not overwrite the PR #1 migration with that copy. Its webhook replaces grant_credits_for_payment, and its checkout requires an idempotency header and a session-status endpoint; frontend and webhook changes must be integrated together.
- Credit ledger conflict: PR #2 records generation charge/refund rows in credit_transactions; PR #5 records purchases in stripe_credit_payments; current PR #1 credits purchases directly through processed_payments and grant_credits_for_payment. These are three distinct accounting paths. A single authoritative ledger and a reviewed migration sequence must be agreed before production.
- PR #2, #3 and #5 are open, unmerged branches. This review did not merge, rebase, or modify those branches.

### Test scope and live database boundary
- The Node suite now includes pure regression tests for missing/malformed bearer tokens, invalid Supabase user results, fail-closed rate-limit decisions, foreign/partial/duplicate ownership rows, mismatched Replicate IDs, invalid inputs and Stripe Checkout validation.
- These tests are policy/unit tests, not full API route integration tests. They do not execute Supabase Auth, PostgREST, PostgreSQL SECURITY DEFINER functions, RLS policies, Stripe signature verification against a live endpoint, or concurrent transactions.
- The repository contains no baseline schema migrations for profiles, generations, or processed_payments. No Supabase connection/connector or schema export was available during this review. Therefore the live schema, existing RLS policies, table grants, legacy decrement_credit / add_credits RPC definitions, function owners and deployed EXECUTE privileges remain unverified. The migration preflight is a fail-closed guard, not proof of compatibility.
- Do not mark this PR ready or deploy until the live schema/RLS/RPC inspection and staging migration/integration tests are complete.
### Checkout success-page verification correction
- The previous success page trusted the client-controlled credits query parameter and displayed a successful purchase without checking Stripe or the database. This did not itself grant credits, but it falsely represented payment completion.
- Checkout now returns Stripe's {CHECKOUT_SESSION_ID} placeholder and binds the session to client_reference_id plus server metadata.
- Added authenticated GET /api/credits/status: retrieves the session directly from Stripe, verifies mode and account ownership against the Supabase-authenticated user, checks paid status and then checks the durable processed_payments marker before returning confirmed credits.
- Reworked pages/success-credits.js to poll the server endpoint and never derive a confirmed balance from URL parameters.
- This payment-status endpoint uses the current PR #1 processed_payments marker. PR #5's separate stripe_credit_payments ledger and its status endpoint must be reconciled rather than merged over this implementation.
### Static SQL/RPC/RLS review of the dependent branches
- PR #1 migration: api_rate_limits has RLS enabled, no client grants, and service_role table access; consume_api_rate_limit and grant_credits_for_payment revoke client/PUBLIC execution and grant service_role. Both functions use a restricted search_path and check auth.role() = service_role. processed_payments is also switched to RLS with client access revoked. This is only a static review; deployed ownership/grants cannot be inspected here.
- PR #2 migration: credit_transactions enables RLS with an auth.uid() = user_id SELECT policy and grants SELECT to authenticated/service_role. reserve_generation_credit and refund_generation_credit revoke PUBLIC/anon/authenticated execution and grant service_role. Both SECURITY DEFINER functions currently declare search_path = public, pg_temp; before integration, remove writable public from the function search_path (the table references are schema-qualified) and confirm function ownership/grants on staging. refund_generation_credit should also raise if the profile balance UPDATE affects no row, otherwise a missing profile could allow the refund ledger/status update to commit without restoring credits.
- PR #5 migration: stripe_credit_payments enables RLS, revokes anon/authenticated access and grants service_role; its RPCs revoke PUBLIC/anon/authenticated execution and grant service_role. SECURITY DEFINER search_path is pg_catalog, public; prefer a path without public where all relations are schema-qualified, and verify schema CREATE privileges and function owner in staging. record_stripe_refund currently revokes credits from the user's aggregate current balance rather than tracing the purchased credit lot; it can therefore consume unrelated/promo credits. Partial refunds are recorded but do not proportionally revoke credits.
- None of these static findings can establish actual SECURITY DEFINER owners, RLS policy effectiveness, grants inherited through roles, or the real schema. Those require read-only inspection of the deployed Supabase database.
### Error-log disclosure hardening
- API route and auth/rate-limit logs now record provider/database error codes or error class names instead of raw error.message text. Public API responses continue to use fixed messages and do not return internal causes, SQL details, tokens or provider payloads.