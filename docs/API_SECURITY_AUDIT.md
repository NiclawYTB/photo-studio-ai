# API security audit — Phase 1 / PR #1

## Scope inspected

Repository snapshot: `main` at `cbc7a1201abece90e48a59268f650cc63edf12b7` (2026-12-15 audit).

Inspected the complete tracked file tree, all seven API route files, the Supabase client module, the package manifest, README, generation prompt builder, and the frontend call sites relevant to authentication and generation polling.

API routes:
- `pages/api/generate.js`
- `pages/api/status.js`
- `pages/api/me.js`
- `pages/api/profile.js`
- `pages/api/generations/update.js`
- `pages/api/credits/buy.js`
- `pages/api/credits/webhook.js`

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
- Applied centralized authentication to `GET /api/me`, `POST /api/profile`, `POST /api/generate`, and `POST /api/credits/buy`.
- Secured `GET /api/status`: IDs are strictly validated, capped at 10, checked against rows owned by the authenticated user before contacting Replicate, and unknown/non-owned IDs receive the same 404 response.
- Hardened `POST /api/generations/update`: strict input checks, HTTPS-only image URL validation restricted to `replicate.delivery`, ownership check before querying Replicate, exact output URL match against the owned prediction, and ownership-scoped update.
- Hardened `POST /api/generate`: JPEG data URL and binary signature validation, 10 MiB decoded-image limit, strict request keys/selections validation, sanitized provider errors, and refund/cancel attempts when generation persistence fails.
- Hardened Stripe checkout creation and webhook processing: server-derived pack prices, strict payload validation, payment-status/currency/amount/metadata checks, bounded raw webhook body, and preserved support for already-created checkout sessions.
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
- Expand automated tests to cover route-level authentication, IDOR, webhook replay, and concurrent credit operations. Current tests cover reusable input validators and pure Stripe checkout metadata validation; they do not execute API routes or PostgreSQL transactions.
- Validate SQL migration execution and concurrent behavior against a Supabase staging project.
- Confirm Replicate output URLs use the expected `replicate.delivery` hostname for the deployed model/account.
- Add startup-time environment validation and verify secret exposure against deployment settings.
- GitHub Actions now runs `npm test`, `npm audit --omit=dev`, and `npm run build`; check the latest run before considering the code verified. The project is JavaScript-only and has no typecheck script or separately configured linter. The Next.js build itself performs lint/type validity checks when configured.

## Verification status

This branch was edited through GitHub's API. GitHub Actions executes the Node tests, production dependency audit, and Next.js build; inspect the latest run for the final commit. No live Supabase migration, RLS audit, or integration test against Supabase/Replicate/Stripe has been executed. No claim of production readiness is made.
