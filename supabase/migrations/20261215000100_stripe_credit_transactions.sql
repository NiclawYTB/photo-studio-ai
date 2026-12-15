-- Stripe payment crediting: one database transaction per Checkout session.
-- Run once in Supabase SQL Editor or through the project's migration workflow.

create table if not exists public.stripe_credit_payments (
  session_id text primary key,
  checkout_event_id text not null,
  user_id uuid not null references public.profiles(id) on delete restrict,
  credits integer not null check (credits > 0),
  amount integer not null check (amount > 0),
  currency text not null check (currency = 'eur'),
  status text not null check (status in ('paid', 'partial_refund', 'refunded')),
  credits_revoked integer not null default 0 check (credits_revoked >= 0),
  refund_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists stripe_credit_payments_user_id_idx
  on public.stripe_credit_payments(user_id);

alter table public.stripe_credit_payments enable row level security;
revoke all on public.stripe_credit_payments from anon, authenticated;
grant all on public.stripe_credit_payments to service_role;

create or replace function public.apply_stripe_checkout(
  p_session_id text,
  p_event_id text,
  p_user_id uuid,
  p_credits integer,
  p_amount integer,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  inserted_count integer;
begin
  if p_session_id is null or p_session_id !~ '^cs_(test|live)_[A-Za-z0-9]+$'
     or p_event_id is null or p_event_id = ''
     or p_user_id is null
     or p_credits is null or p_credits <= 0
     or p_amount is null or p_amount <= 0
     or p_currency is distinct from 'eur' then
    raise exception 'Invalid Stripe checkout parameters' using errcode = '22023';
  end if;

  insert into public.stripe_credit_payments
    (session_id, checkout_event_id, user_id, credits, amount, currency, status)
  values
    (p_session_id, p_event_id, p_user_id, p_credits, p_amount, p_currency, 'paid')
  on conflict (session_id) do nothing;

  get diagnostics inserted_count = row_count;
  if inserted_count = 0 then
    return jsonb_build_object('applied', false, 'reason', 'duplicate');
  end if;

  update public.profiles
     set credits = coalesce(credits, 0) + p_credits
   where id = p_user_id;

  if not found then
    raise exception 'Profile not found for Stripe payment' using errcode = 'P0002';
  end if;

  return jsonb_build_object('applied', true, 'credits', p_credits);
end;
$$;

create or replace function public.record_stripe_refund(
  p_session_id text,
  p_event_id text,
  p_full_refund boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  payment public.stripe_credit_payments%rowtype;
  revoked integer := 0;
  current_balance integer := 0;
begin
  if p_session_id is null or p_event_id is null or p_event_id = '' then
    raise exception 'Invalid Stripe refund parameters' using errcode = '22023';
  end if;

  select * into payment
    from public.stripe_credit_payments
   where session_id = p_session_id
   for update;

  if not found then
    raise exception 'Stripe payment record not found' using errcode = 'P0002';
  end if;

  if payment.status = 'refunded' then
    return jsonb_build_object('duplicate', true, 'credits_revoked', payment.credits_revoked);
  end if;

  if not p_full_refund then
    update public.stripe_credit_payments
       set status = 'partial_refund',
           refund_event_id = p_event_id,
           updated_at = now()
     where session_id = p_session_id;
    return jsonb_build_object('partial', true, 'credits_revoked', 0);
  end if;

  select coalesce(credits, 0) into current_balance
    from public.profiles
   where id = payment.user_id
   for update;

  if not found then
    raise exception 'Profile not found for Stripe refund' using errcode = 'P0002';
  end if;

  revoked := least(payment.credits, greatest(current_balance, 0));
  update public.profiles
     set credits = greatest(current_balance - payment.credits, 0)
   where id = payment.user_id;

  update public.stripe_credit_payments
     set status = 'refunded',
         credits_revoked = greatest(0, least(payment.credits, revoked)),
         refund_event_id = p_event_id,
         updated_at = now()
   where session_id = p_session_id;

  return jsonb_build_object('refunded', true, 'credits_revoked', greatest(0, least(payment.credits, revoked)));
end;
$$;

revoke all on function public.apply_stripe_checkout(text, text, uuid, integer, integer, text) from public, anon, authenticated;
revoke all on function public.record_stripe_refund(text, text, boolean) from public, anon, authenticated;
grant execute on function public.apply_stripe_checkout(text, text, uuid, integer, integer, text) to service_role;
grant execute on function public.record_stripe_refund(text, text, boolean) to service_role;
