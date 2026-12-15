-- API security primitives. Apply with Supabase CLI before deploying this PR.
-- All RPCs are restricted to the server-side service_role client.

-- Refuse to install the payment RPC unless its assumptions match the live schema.
-- This migration intentionally does not invent or alter legacy application tables.
do $
declare
  v_required_columns integer;
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.processed_payments') is null then
    raise exception 'API security migration preflight failed: profiles or processed_payments table is missing';
  end if;

  if not exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass
      and a.attname = 'id' and a.attnum > 0 and not a.attisdropped
      and a.atttypid = 'uuid'::regtype
  ) then
    raise exception 'API security migration preflight failed: profiles.id must be UUID';
  end if;

  if not exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass
      and a.attname = 'id' and a.attnum > 0 and not a.attisdropped
      and a.attnotnull
  ) then
    raise exception 'API security migration preflight failed: profiles.id must be NOT NULL';
  end if;

  if not exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.profiles'::regclass
      and i.indisunique and i.indisvalid and i.indpred is null
      and i.indnkeyatts = 1 and a.attname = 'id'
  ) then
    raise exception 'API security migration preflight failed: profiles.id needs a valid unique index';
  end if;

  if not exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.processed_payments'::regclass
      and a.attname = 'session_id' and a.attnum > 0 and not a.attisdropped
      and a.attnotnull
  ) then
    raise exception 'API security migration preflight failed: processed_payments.session_id must be NOT NULL';
  end if;

  if not exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.profiles'::regclass
      and a.attname = 'credits' and a.attnum > 0 and not a.attisdropped
      and a.atttypid in ('smallint'::regtype, 'integer'::regtype, 'bigint'::regtype)
  ) then
    raise exception 'API security migration preflight failed: profiles.credits must be an integer or numeric column';
  end if;

  if not exists (
    select 1 from pg_attribute a
    where a.attrelid = 'public.processed_payments'::regclass
      and a.attname = 'session_id' and a.attnum > 0 and not a.attisdropped
      and a.atttypid in ('text'::regtype, 'character varying'::regtype, 'character'::regtype)
  ) then
    raise exception 'API security migration preflight failed: processed_payments.session_id must be a text column';
  end if;

  if not exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.processed_payments'::regclass
      and i.indisunique and i.indisvalid and i.indpred is null
      and i.indnkeyatts = 1 and a.attname = 'session_id'
  ) then
    raise exception 'API security migration preflight failed: processed_payments.session_id needs a valid unique index';
  end if;

  select count(*) into v_required_columns
  from pg_attribute a
  where a.attrelid = 'public.processed_payments'::regclass
    and a.attnum > 0 and not a.attisdropped
    and a.attname <> 'session_id'
    and a.attnotnull
    and not a.atthasdef
    and a.attidentity = ''
    and a.attgenerated = '';

  if v_required_columns > 0 then
    raise exception 'API security migration preflight failed: processed_payments has additional required columns without defaults';
  end if;
end;
$;

create table if not exists public.api_rate_limits (
  subject text not null,
  action text not null,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  primary key (subject, action)
);

alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from public, anon, authenticated;
grant all on table public.api_rate_limits to service_role;

-- Payment idempotency markers are server-internal data, never client-readable.
alter table public.processed_payments enable row level security;
revoke all on table public.processed_payments from public, anon, authenticated;
grant all on table public.processed_payments to service_role;

create or replace function public.consume_api_rate_limit(
  p_subject text,
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, auth, pg_temp
as $$
declare
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'permission denied';
  end if;

  if p_subject is null or length(p_subject) > 200
     or p_action is null or length(p_action) > 80
     or p_limit < 1 or p_limit > 10000
     or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'invalid rate limit arguments';
  end if;

  insert into public.api_rate_limits (
    subject, action, window_started_at, request_count
  )
  values (p_subject, p_action, v_now, 1)
  on conflict (subject, action) do update
  set
    request_count = case
      when public.api_rate_limits.window_started_at
        + make_interval(secs => p_window_seconds) <= v_now then 1
      else least(public.api_rate_limits.request_count + 1, p_limit + 1)
    end,
    window_started_at = case
      when public.api_rate_limits.window_started_at
        + make_interval(secs => p_window_seconds) <= v_now then v_now
      else public.api_rate_limits.window_started_at
    end
  returning request_count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, text, integer, integer)
  to service_role;

-- The payment marker and credit balance update happen in one PostgreSQL
-- transaction. A crash cannot leave a processed marker without the credits.
create or replace function public.grant_credits_for_payment(
  p_session_id text,
  p_user_id uuid,
  p_amount integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, auth, pg_temp
as $$
declare
  v_inserted integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'permission denied';
  end if;

  if p_session_id is null or length(p_session_id) < 8 or length(p_session_id) > 255
     or p_user_id is null
     or p_amount is null or p_amount < 1 or p_amount > 500 then
    raise exception 'invalid payment grant arguments';
  end if;

  insert into public.processed_payments (session_id)
  values (p_session_id)
  on conflict (session_id) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return false;
  end if;

  update public.profiles
  set credits = coalesce(credits, 0) + p_amount
  where id = p_user_id;

  if not found then
    raise exception 'profile not found for payment';
  end if;

  return true;
end;
$$;

revoke all on function public.grant_credits_for_payment(text, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.grant_credits_for_payment(text, uuid, integer)
  to service_role;
