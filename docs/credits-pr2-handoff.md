# PR #2 — credit accounting: audit and handoff

## Changes currently implemented in this branch

- Adds a credit transaction ledger for generation charges and refunds.
- Adds `reserve_generation_credit`: debit, generation-row creation and charge-ledger insertion run in one PostgreSQL transaction.
- Adds `refund_generation_credit`: locks the generation row, verifies ownership and confirmed failure, and uses the ledger's unique key to prevent a second refund.
- Fixes refund retries: after the first refund changes the generation status to `refunded`, a repeated call now returns the current balance instead of failing.
- Adds schema preflight checks so the migration aborts before changing data if required columns/types are absent or incompatible.
- Changes `POST /api/generate` to reserve a credit before calling Replicate and avoids refunding ambiguous create-request failures.
- Adds `POST /api/generations/fail`: it verifies the Replicate prediction server-side, accepts only terminal `failed` / `canceled` states, marks the generation failed, then calls the idempotent refund RPC.
- Updates the success page to request a refund only after Replicate reports a terminal failure.

## Critical schema limitation — not verified against the real Supabase project

The Git repository's `main` tree contains no pre-existing `supabase/migrations` directory or SQL schema definition. The PR branch contains only the migration introduced by this PR. Therefore the actual production schema cannot be proven from repository files.

The migration now fails closed unless all of these are true:

1. `public.profiles.id` is uuid and `public.profiles.credits` is integer.
2. `public.generations.id` and `user_id` are uuid.
3. `public.generations.selections` is jsonb.
4. `public.generations.prediction_id`, `image_url`, and `created_at` already exist.

These are explicit preconditions, not claims that the live Supabase schema satisfies them. Do not apply the migration to production until a schema export or read-only schema inspection confirms them. The new migration has not been run against PostgreSQL.

## Remaining blockers before production

- The current polling route `pages/api/status.js` in this PR branch still queries Replicate directly and has not been integrated with a durable reconciliation flow. PR #1 contains separate API hardening work; this PR branch does not automatically include that branch's changes.
- No scheduled reconciliation worker exists yet for reservations left in `pending` / `processing`, including a server interruption after Replicate accepted a request.
- A Replicate create timeout can be ambiguous: the reservation is kept (safe against an incorrect refund), but the frontend does not yet persist and resume the returned `generation_id`. If Replicate accepted the request but its prediction ID was lost, automatic reconciliation is not implemented.
- The Stripe purchase webhook still uses the existing `processed_payments` + `add_credits` path. It is intentionally outside PR #2's scope, so the new ledger currently records generation charges/refunds, not purchase credits. A complete account-wide ledger requires coordination with the Stripe PR.
- The live Supabase schema, RLS policies, existing `decrement_credit` / `add_credits` definitions, and every deployed caller remain unverified.
- No PostgreSQL concurrency/integration tests or API tests have been added. The repository has no configured test runner or test script.

## Required verification

1. Obtain a read-only schema export from the actual Supabase project, including table columns/types/defaults, constraints, indexes, functions, grants and RLS policies.
2. Reconcile this migration with that schema; do not guess at primary-key types or existing constraints.
3. Apply to a disposable/staging database and test concurrent reservations, insufficient balance, repeated reservation, repeated refund, wrong-owner refund, transaction rollback, terminal failure and retry after interruption.
4. Integrate a durable reconciliation job and persist `generation_id` client-side for uncertain outcomes.
5. Coordinate the ledger with the Stripe credit-grant transaction in the Stripe PR.
6. Run the actual test/build/lint suite and inspect GitHub Actions results.

## Verification status

- GitHub diff and changed files: inspected.
- Migration and API changes: reviewed statically only.
- PostgreSQL migration: not executed.
- Automated tests: not executed.
- Build/lint: not executed.
- Production schema compatibility: unverified.
- Production readiness: **not ready**.

Do not deploy or merge until the blockers above are closed.
