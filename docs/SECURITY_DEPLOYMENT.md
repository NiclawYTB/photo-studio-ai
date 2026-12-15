# API security migration and deployment checklist

## Before deploying this branch

1. Take a Supabase database backup / confirm point-in-time recovery is available.
2. Inspect the live schema:
   - `public.profiles.id` is UUID and `public.profiles.credits` is the canonical integer/numeric balance.
   - `public.processed_payments.session_id` exists and has a UNIQUE or PRIMARY KEY constraint.
   - The existing `decrement_credit` and `add_credits` RPC signatures still match the API calls.
3. Review the existing RLS policies for `profiles` and `generations`. Do not replace them blindly; the repository snapshot did not include the existing schema or migrations.
4. Apply `supabase/migrations/20261215010000_api_security.sql` to the intended Supabase project using the normal reviewed migration process.
5. Verify the migration created `consume_api_rate_limit` and `grant_credits_for_payment`, and that only `service_role` can execute them.
6. Deploy the application only after the migration is present. The API rate limiter intentionally fails closed with HTTP 503 when its database RPC is unavailable.

## Rate limits currently configured

All limits are per authenticated Supabase user and are stored in PostgreSQL, so they are shared across serverless instances.

| Endpoint | Limit | Window |
| --- | ---: | ---: |
| `GET /api/me` | 60 | 60 seconds |
| `GET /api/status` | 60 | 60 seconds |
| `POST /api/generate` | 10 | 600 seconds |
| `POST /api/profile` | 10 | 60 seconds |
| `POST /api/generations/update` | 30 | 60 seconds |
| `POST /api/credits/buy` | 5 | 3600 seconds |

A rate-limited request returns HTTP 429 and a `Retry-After` header. The fixed-window counter keeps one row per user and action.

## Stripe credit processing

- The checkout success URL includes Stripe's `{CHECKOUT_SESSION_ID}` placeholder. The browser must never display a credit balance from a query parameter.
- `GET /api/credits/status` requires the user's Supabase access token, retrieves the Checkout Session from Stripe, checks account ownership and payment mode, and reports `confirmed` only after the matching `processed_payments` marker exists.

The webhook now calls `grant_credits_for_payment`, which inserts the processed Checkout Session marker and increments the profile balance in one PostgreSQL transaction. Replayed sessions return a duplicate result and do not grant credits again.

Before enabling live payments, verify the migration against a staging database and test:
- first successful paid checkout;
- duplicate webhook delivery;
- concurrent duplicate deliveries;
- missing profile rollback;
- failed database transaction followed by Stripe retry;
- old still-pending checkout sessions created before the metadata amount field was introduced.

## Still requiring live-environment verification

- The pre-existing `decrement_credit` and `add_credits` functions were not included in this repository. Their transaction behavior and permissions must be inspected in Supabase.
- Existing RLS policies and table grants must be reviewed in the live database.
- The API validation tests check input validators; they do not replace authenticated route integration tests against Supabase, Replicate, and Stripe.
- The JPEG validation checks data-URL syntax, size, and JPEG signature markers. It is not a full image decoder.
- CI runs against placeholder public Supabase configuration. It verifies tests and build, not live service connectivity.
