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

- Added `lib/apiSecurity.js` with shared Supabase token verification and consistent 401/503 handling.
- Applied centralized authentication to `GET /api/me`, `POST /api/profile`, `POST /api/generate`, and `POST /api/credits/buy`.
- Secured `GET /api/status`: IDs are strictly validated, capped at 10, checked against rows owned by the authenticated user before contacting Replicate, and unknown/non-owned IDs receive the same 404 response.
- Hardened `POST /api/generations/update`: strict input checks, HTTPS-only image URL validation restricted to `replicate.delivery`, ownership-scoped update, and 404 when no owned generation matches.
- Hardened `POST /api/generate`: JPEG data URL and binary signature validation, 10 MiB decoded-image limit, strict request keys/selections validation, sanitized provider errors, and refund/cancel attempts when generation persistence fails.
- Hardened Stripe checkout creation and webhook processing: server-derived pack prices, strict payload validation, payment-status/currency/amount/metadata checks, bounded raw webhook body, and preserved support for already-created checkout sessions.
- Updated `pages/success.js` to send the Supabase access token during status polling and to handle non-2xx/malformed status responses without breaking the generation flow.
- Added `.env.example` with empty placeholders and `.gitignore` rules for local secrets/build output.
- Provider/database details are logged server-side rather than returned in public API error messages.

## Not yet completed — do not treat this branch as production-ready

- Verify the exact deployed SQL definitions and add migrations for RLS, RPC authorization, transactional credit operations, and uniqueness constraints. This requires the actual current database schema and existing deployed SQL definitions; none are tracked here.
- Make webhook idempotency and credit granting atomic in the database. The current two-step insert/RPC pattern still has a crash window; a single SQL transaction/RPC is required.
- Add a distributed rate limiter suitable for the deployment target. No Redis/Upstash or other distributed rate-limit dependency/configuration is currently present.
- Add automated tests for auth, IDOR, malformed inputs, image validation, webhook replay, and concurrent credit operations.
- Add startup-time environment validation and verify secret exposure against deployment settings.
- Run lint, typecheck, tests, and production build. These checks have not been run by the GitHub file-editing connection.

## Verification status

This branch was edited through GitHub's API. Runtime commands, integration tests against Supabase/Replicate/Stripe, and a production build were not executed. No claim of passing tests or production readiness is made.
