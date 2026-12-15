# Stripe hardening — audit, rollout and verification

## Audit findings on `security/api-hardening`

- Checkout accepted a client-selected custom amount. The amount was range-checked and recomputed server-side, but custom packs were not a fixed catalogue and the browser's success URL carried the credit count.
- Checkout did not set a stable Stripe idempotency key and had no persistent application-level request key.
- The webhook correctly disabled Next.js body parsing and verified the Stripe signature, but only handled `checkout.session.completed`.
- The webhook inserted a row into `processed_payments` and then called `add_credits` as a separate database operation. A crash between those operations could permanently suppress a retry without granting credits. Deleting the marker on an RPC error was only a compensating action, not an atomic transaction.
- The success page trusted the `credits` URL parameter and displayed a confirmed-payment message without server verification.
- Refund events were not handled.
- The repository did not contain a checked-in schema/migration defining `profiles`, `processed_payments`, `add_credits` or `decrement_credit`. The current implementation therefore adds a dedicated payment ledger and transactional RPCs rather than assuming the unknown shape of the legacy table.

## Changes in this PR

- Server-only pack catalogue in `lib/stripePacks.js`; the browser sends only a pack identifier and, for the custom option, an integer euro amount that is range-checked and converted to cents on the server.
- Checkout requires an authenticated Supabase user, a valid UUID idempotency key, a valid HTTPS application URL, and uses Stripe's idempotency support. User identity is stored in both Checkout metadata and `client_reference_id`.
- Webhook verifies the raw request body and Stripe signature, limits body size, validates Checkout mode/status/currency/user/pack/credit count/total, and handles completed, asynchronous success/failure, and refund events.
- New SQL RPC `apply_stripe_checkout` writes a unique session ledger row and increments `profiles.credits` in the same PostgreSQL transaction. A replay for the same session cannot increment credits again. If the profile update fails, the whole transaction rolls back so Stripe can retry.
- New SQL RPC `record_stripe_refund` handles repeated refund events. A full refund removes up to the original purchase's credit quantity from the current balance without allowing a negative balance. Partial refunds are recorded but do not revoke credits automatically.
- New authenticated `GET /api/credits/status` retrieves the session from Stripe and verifies ownership before reporting payment state.
- The success page no longer trusts URL credit values; it polls the server and only displays credits after the ledger says the grant completed.
- Structured operational logs contain Stripe identifiers and internal user IDs, but no card numbers, CVCs, or payment-method details.

## Required database assumptions

The migration expects `public.profiles(id uuid, credits integer)`, consistent with the profile lookup and credit usage code in this repository. It creates `public.stripe_credit_payments` and two service-role-only RPCs. Review the live Supabase schema before applying it, especially the type of `profiles.credits` and whether the table has additional constraints or triggers.

## Stripe and Vercel configuration

1. Set server-only `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the deployment environment. Never prefix either with `NEXT_PUBLIC_`.
2. Set `NEXT_PUBLIC_URL` to the canonical HTTPS origin.
3. Register the webhook endpoint `https://<your-domain>/api/credits/webhook`.
4. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `charge.refunded`. Checkout currently explicitly enables card payments; asynchronous events are handled defensively if payment methods are expanded later.
5. Keep Stripe test keys and test webhook secrets together in preview/test environments; use live keys and the live endpoint secret only in production.
6. Apply `supabase/migrations/20261215000100_stripe_credit_transactions.sql` before deploying the application code.

## Rollout

1. Back up the Supabase database and inspect `profiles.credits`.
2. Apply the migration in staging first. Confirm the new table and both RPCs exist and that only `service_role` can execute them.
3. Deploy the branch to a preview environment and configure Stripe test credentials/webhook.
4. Run the test checklist below with Stripe test mode and inspect the payment ledger and profile balance after each case.
5. Deploy the same migration and application revision to production, then configure the live webhook endpoint and secrets.
6. Monitor webhook delivery failures and the structured `stripe.*` logs after rollout.

## Verification checklist

Not executed by the GitHub editing session. Run these in staging before production:

- [ ] Valid fixed-pack checkout: expected amount and credits.
- [ ] Valid custom checkout at minimum and maximum bounds.
- [ ] Reject unknown pack, fractional amount, zero, negative, and over-limit custom amount.
- [ ] Reject missing/invalid authentication and missing/invalid idempotency key.
- [ ] Reject forged webhook signature and oversized body.
- [ ] Replay the same successful Checkout event/session: profile credits increase only once.
- [ ] Completed but unpaid session: no credits.
- [ ] Async success: credits applied once; async failure: no credits.
- [ ] Wrong currency, amount, user metadata, client reference, or pack metadata: no credits.
- [ ] Simulate a missing profile / failing RPC: ledger insert and credit increment both roll back; Stripe receives 5xx and can retry.
- [ ] Full refund and replay: credits are revoked at most once.
- [ ] Partial refund: recorded, with no automatic credit revocation.
- [ ] Open success URL directly or alter query parameters: no false confirmation or client-controlled credit count.

Suggested local webhook forwarding: `stripe listen --forward-to localhost:3000/api/credits/webhook`. Use Stripe CLI test events / real test-mode Checkout sessions; a generic synthetic event is not sufficient to validate the full Checkout metadata path.

## Known limitations / follow-up

- Checkout reuses the PostgreSQL-backed distributed limiter from the preceding API-security branch: at most 5 checkout requests per authenticated user per hour. It fails closed if the rate-limit RPC is unavailable. Verify that the API-security migration is applied in the target environment.
- Credits are fungible in the existing `profiles.credits` balance. On full refund, this implementation deducts up to the original purchase quantity from the current balance; it cannot distinguish purchased credits from promotional credits or track which source was spent. A dedicated credit-lot ledger/debt policy would be needed for exact source-level reversals.
- The migration has not been run against the live Supabase project in this session. Confirm the live schema before applying.
- Added focused Node tests in `tests/stripeValidation.test.cjs` for fixed/custom pack resolution, invalid pack inputs, paid Checkout session shape, environment mode, user identity, currency, amount, credits, and session ID validation.
- GitHub Actions run `49430243191` completed successfully on commit `985eddb0f727e54d34ef2d097b1a9d1128ef36ad`: dependency installation, `npm test`, `npm audit --omit=dev`, and `npm run build` all succeeded. This does not replace Stripe CLI or PostgreSQL integration tests.
- PR #2 is currently a separate branch based on `main`; its `credit_transactions` ledger is not part of this PR's base. Before combining the changes, record Stripe purchases in that ledger (with a unique payment reference/type constraint) or document and approve a single canonical ledger strategy.
