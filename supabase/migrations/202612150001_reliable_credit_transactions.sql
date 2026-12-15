-- Phase 1 / PR #2: reliable, idempotent generation credit accounting.
-- This repository has no pre-existing SQL schema migrations. Fail closed unless
-- the existing Supabase schema matches the columns required by this migration.
begin;

do $pr2$
declare v_type text;
begin
  select data_type into v_type from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='id';
  if v_type is distinct from 'uuid' then raise exception 'PR2 schema check failed: profiles.id must be uuid (found %)', coalesce(v_type,'missing'); end if;
  select data_type into v_type from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='credits';
  if v_type is distinct from 'integer' then raise exception 'PR2 schema check failed: profiles.credits must be integer (found %)', coalesce(v_type,'missing'); end if;
  select data_type into v_type from information_schema.columns where table_schema='public' and table_name='generations' and column_name='id';
  if v_type is distinct from 'uuid' then raise exception 'PR2 schema check failed: generations.id must be uuid (found %)', coalesce(v_type,'missing'); end if;
  select data_type into v_type from information_schema.columns where table_schema='public' and table_name='generations' and column_name='user_id';
  if v_type is distinct from 'uuid' then raise exception 'PR2 schema check failed: generations.user_id must be uuid (found %)', coalesce(v_type,'missing'); end if;
  select data_type into v_type from information_schema.columns where table_schema='public' and table_name='generations' and column_name='selections';
  if v_type is distinct from 'jsonb' then raise exception 'PR2 schema check failed: generations.selections must be jsonb (found %)', coalesce(v_type,'missing'); end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='generations' and column_name='prediction_id') then raise exception 'PR2 schema check failed: generations.prediction_id is missing'; end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='generations' and column_name='image_url') then raise exception 'PR2 schema check failed: generations.image_url is missing'; end if;
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='generations' and column_name='created_at') then raise exception 'PR2 schema check failed: generations.created_at is missing'; end if;
end;
$pr2$;

alter table public.generations
  add column if not exists status text not null default 'processing',
  add column if not exists billing_status text not null default 'charged',
  add column if not exists finished_at timestamptz,
  add column if not exists error_code text;

do $pr2$
begin
  if not exists (select 1 from pg_constraint where conname = 'generations_pr2_status_check' and conrelid = 'public.generations'::regclass) then
    alter table public.generations add constraint generations_pr2_status_check check (status in ('pending','processing','succeeded','failed','refunded'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'generations_pr2_billing_status_check' and conrelid = 'public.generations'::regclass) then
    alter table public.generations add constraint generations_pr2_billing_status_check check (billing_status in ('not_charged','charged','refund_pending','refunded'));
  end if;
end;
$pr2$;

create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  generation_id uuid references public.generations(id) on delete restrict,
  payment_reference text,
  type text not null check (type in ('generation_charge','generation_refund','purchase','adjustment')),
  amount integer not null check (amount <> 0),
  reason text not null,
  created_at timestamptz not null default now()
);

create unique index if not exists credit_transactions_generation_type_uidx
  on public.credit_transactions(generation_id, type)
  where generation_id is not null;
create index if not exists credit_transactions_user_created_idx
  on public.credit_transactions(user_id, created_at desc);

alter table public.credit_transactions enable row level security;
drop policy if exists "Users can read own credit transactions" on public.credit_transactions;
create policy "Users can read own credit transactions"
  on public.credit_transactions for select
  using (auth.uid() = user_id);

-- Reserve one credit and create the generation in the same DB transaction.
create or replace function public.reserve_generation_credit(
  p_user_id uuid, p_generation_id uuid, p_selections jsonb default '{}'::jsonb
) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_balance integer;
begin
  if p_user_id is null or p_generation_id is null then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;

  -- Serialize retries that reuse the same generation UUID before checking the ledger.
  perform pg_advisory_xact_lock(hashtextextended(p_generation_id::text, 0));

  -- Idempotent retry: an existing reservation must not charge again.
  if exists (select 1 from public.credit_transactions
             where generation_id = p_generation_id and type = 'generation_charge') then
    if not exists (select 1 from public.generations
                   where id = p_generation_id and user_id = p_user_id) then
      raise exception 'generation_owner_mismatch' using errcode = '42501';
    end if;
    select credits into v_balance from public.profiles where id = p_user_id;
    return v_balance;
  end if;

  update public.profiles
     set credits = credits - 1
   where id = p_user_id and credits >= 1
   returning credits into v_balance;

  if not found then
    if not exists (select 1 from public.profiles where id = p_user_id) then
      raise exception 'profile_not_found' using errcode = 'P0002';
    end if;
    return null;
  end if;

  insert into public.generations
    (id, user_id, selections, status, billing_status, created_at)
  values
    (p_generation_id, p_user_id, coalesce(p_selections, '{}'::jsonb),
     'pending', 'charged', now());

  insert into public.credit_transactions
    (user_id, generation_id, type, amount, reason)
  values
    (p_user_id, p_generation_id, 'generation_charge', -1, 'Generation reserved');

  return v_balance;
end;
$$;

-- A refund is allowed only once and only for the owner of the reservation.
create or replace function public.refund_generation_credit(
  p_user_id uuid, p_generation_id uuid, p_reason text default 'Generation failed'
) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_balance integer;
  v_status text;
begin
  -- Serialize all refund attempts for this generation.
  select status into v_status from public.generations
   where id = p_generation_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'generation_not_found_or_not_owned' using errcode = 'P0002';
  end if;

  -- A retry after a successful refund must remain successful although the
  -- generation status has already changed from failed to refunded.
  if exists (select 1 from public.credit_transactions
             where generation_id = p_generation_id and type = 'generation_refund') then
    select credits into v_balance from public.profiles where id = p_user_id;
    return v_balance;
  end if;

  if v_status <> 'failed' then
    raise exception 'generation_not_failed' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.credit_transactions
                 where generation_id = p_generation_id and type = 'generation_charge') then
    raise exception 'generation_not_charged' using errcode = '22023';
  end if;

  update public.profiles set credits = credits + 1
   where id = p_user_id returning credits into v_balance;

  insert into public.credit_transactions
    (user_id, generation_id, type, amount, reason)
  values (p_user_id, p_generation_id, 'generation_refund', 1,
          coalesce(nullif(p_reason, ''), 'Generation failed'));

  update public.generations
     set status = 'refunded', billing_status = 'refunded',
         finished_at = coalesce(finished_at, now())
   where id = p_generation_id and user_id = p_user_id;

  return v_balance;
end;
$$;

-- Only trusted server-side service role may execute accounting RPCs.
revoke all on function public.reserve_generation_credit(uuid, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.refund_generation_credit(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_generation_credit(uuid, uuid, jsonb) to service_role;
grant execute on function public.refund_generation_credit(uuid, uuid, text) to service_role;
grant select on public.credit_transactions to authenticated, service_role;

commit;
