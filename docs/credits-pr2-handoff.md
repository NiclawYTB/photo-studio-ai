# PR #2 — credit accounting: review and deployment notes

## Implemented in this branch
- Adds a credit transaction ledger with a unique (generation_id, type) constraint.
- Adds reserve_generation_credit, which decrements profiles.credits, creates the generation row, and writes the charge ledger entry in one PostgreSQL transaction.
- Adds refund_generation_credit, which locks the owned generation and makes the refund idempotent through the unique ledger key.
- Changes POST /api/generate to reserve a generation UUID and credit before calling Replicate.
- Avoids blind refunds when the Replicate request outcome is uncertain.
- Marks successful generation updates as succeeded.

## Important integration work still required before production

The repository SQL schema and all generation polling/failure handlers were not available to the GitHub connector during implementation. The migration therefore encodes assumptions that MUST be checked against the live schema before applying:

1. public.profiles has id uuid and credits integer.
2. public.generations has id uuid (primary key), user_id uuid, selections jsonb, prediction_id, image_url, and created_at.
3. Existing generations.id has a UUID type compatible with the new RPC.
4. No existing constraint conflicts with the new status and billing status values.
5. The migration runs with a role allowed to create functions, alter tables, and grant privileges.

If any assumption is false, adapt the migration before deployment. Do not drop or rewrite existing rows.

## Required follow-up by Claude Code / maintainer
- Inspect every SQL migration and the current definitions of decrement_credit and add_credits; verify all balance column names/types and the exact generation schema.
- Review all Replicate polling/webhook code. On terminal failed or canceled states, call refund_generation_credit only after independently confirming Replicate's terminal state. Never refund on an ambiguous timeout.
- Persist the Replicate prediction ID as soon as possible. Add a reconciliation job for rows stuck in pending / processing, and compare Replicate state before any refund.
- Make the client retain generation_id when the API returns an uncertain outcome; do not silently retry as a new billable generation.
- Update /api/me and any history endpoints if the frontend needs the new status fields.
- Check all old call sites of decrement_credit and add_credits; prevent bypasses of the new ledger.
- Add integration tests against a disposable Supabase/PostgreSQL database: concurrent reservations, insufficient balance, repeated reservation, repeated refund, refund ownership, failure reconciliation, and rollback when generation insertion fails.
- Run the full existing test/build/lint suite after integrating the above. The package manifest currently has no test or lint scripts.

## Deployment
1. Back up the database.
2. Review the assumptions above against the actual Supabase schema.
3. Apply supabase/migrations/202612150001_reliable_credit_transactions.sql in a staging Supabase project first.
4. Run the database integration tests and an end-to-end generation failure/success test.
5. Deploy the application branch only after the migration is verified and applied.
6. Monitor credit_transactions alongside generations and profile balances.

## Current verification status
No application tests, database tests, build, or lint command were executed by this change. Do not interpret the PR as production-ready until the required schema review and tests are complete.