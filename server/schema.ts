// The whole database, as one idempotent script. It runs on the first request after
// a deploy (server/migrate.ts), so nobody ever opens a SQL editor.
//
// Folded from Compound's Money migrations (S1 to the card payer), minus Supabase:
// there is one owner per deployment, so row-level security and auth.uid() are gone
// and every row carries the fixed owner id (OWNER in server/owner.ts).
// Bump SCHEMA_VERSION whenever this changes; migrate.ts re-runs the script then.

export const SCHEMA_VERSION = 1

export const SCHEMA = String.raw`
create table if not exists app_settings (
  key    text primary key,
  value  text not null
);

create table if not exists app_login_attempts (
  at  timestamptz not null default now(),
  ok  boolean not null
);
create index if not exists app_login_attempts_at on app_login_attempts (at desc);

-- One fixed owner. Kept as a column so the Money code reads the same as Compound's.
create or replace function fin_owner() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;

create table if not exists fin_items (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default fin_owner(),
  plaid_item_id         text not null unique,
  institution_id        text,
  institution_name      text not null,
  access_token_enc      text not null,   -- AES-GCM; the key is APP_SECRET, never in the database
  cursor                text,
  status                text not null default 'ok' check (status in ('ok', 'login_required', 'error')),
  error_code            text,
  history_complete      boolean not null default false,
  last_synced_at        timestamptz,
  logo                  text,
  primary_color         text,
  logo_checked_at       timestamptz,
  refresh_requested_at  timestamptz,
  link_session_id       text,
  created_at            timestamptz not null default now()
);
create unique index if not exists fin_items_one_login on fin_items (user_id, institution_id);

create table if not exists fin_accounts (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null default fin_owner(),
  item_id               uuid not null references fin_items(id) on delete cascade,
  plaid_account_id      text not null unique,
  name                  text not null,
  official_name         text,
  mask                  text,
  kind                  text not null check (kind in ('checking', 'savings', 'credit', 'brokerage', 'ira', 'other')),
  plaid_type            text not null,
  plaid_subtype         text,
  current_balance       numeric(14,2),
  available_balance     numeric(14,2),
  currency              text not null default 'USD',
  balance_at            timestamptz,
  include_in_net_worth  boolean not null default true,
  include_in_spending   boolean not null,
  paid_from             uuid references fin_accounts(id) on delete set null,
  created_at            timestamptz not null default now()
);
create index if not exists fin_accounts_item on fin_accounts (item_id);

create or replace function fin_accounts_spending_default()
returns trigger language plpgsql as $$
begin
  new.include_in_spending := coalesce(new.include_in_spending, new.kind in ('checking', 'savings', 'credit'));
  return new;
end $$;
drop trigger if exists fin_accounts_spending_default on fin_accounts;
create trigger fin_accounts_spending_default before insert on fin_accounts
  for each row execute function fin_accounts_spending_default();

create or replace function fin_check_paid_from()
returns trigger language plpgsql as $$
begin
  if new.paid_from is null then return new; end if;
  if new.kind <> 'credit' then raise exception 'Only a card has a paying account'; end if;
  if not exists (select 1 from fin_accounts p where p.id = new.paid_from and p.kind in ('checking', 'savings')) then
    raise exception 'Pick one of your checking or savings accounts';
  end if;
  return new;
end $$;
drop trigger if exists fin_accounts_paid_from on fin_accounts;
create trigger fin_accounts_paid_from before insert or update of paid_from on fin_accounts
  for each row execute function fin_check_paid_from();

create table if not exists fin_categories (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default fin_owner(),
  name        text not null check (length(btrim(name)) between 1 and 40),
  color       text not null default '#5b8cff',
  icon        text not null default '📌' check (char_length(btrim(icon)) between 1 and 16),
  hidden      boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
create unique index if not exists fin_categories_name on fin_categories (user_id, lower(name));

-- kind 'merchant': match is a merchant key. kind 'plaid': match is a Plaid category (detailed or primary).
create table if not exists fin_rules (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default fin_owner(),
  kind         text not null check (kind in ('merchant', 'plaid')),
  match        text not null check (length(match) > 0),
  category_id  uuid not null references fin_categories(id) on delete cascade,
  source       text not null default 'user' check (source in ('user', 'import', 'default')),
  updated_at   timestamptz not null default now(),
  unique (user_id, kind, match)
);

create table if not exists fin_category_limits (
  category_id      uuid not null references fin_categories(id) on delete cascade,
  effective_month  date not null check (extract(day from effective_month) = 1),
  user_id          uuid not null default fin_owner(),
  amount           numeric(12,2) check (amount is null or amount >= 0),
  primary key (category_id, effective_month)
);

create table if not exists fin_income_budget (
  user_id          uuid not null default fin_owner(),
  effective_month  date not null check (extract(day from effective_month) = 1),
  amount           numeric(12,2) check (amount is null or amount >= 0),
  primary key (user_id, effective_month)
);

create table if not exists fin_goals (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default fin_owner(),
  name            text not null check (length(btrim(name)) between 1 and 60),
  type            text not null default 'savings' check (type in ('savings', 'fund', 'invest')),
  mode            text not null default 'target' check (mode in ('target', 'open')),
  kind            text not null default 'want' check (kind in ('need', 'want')),
  target          numeric(12,2) not null default 0 check (target >= 0),
  target_date     date,
  resets          text check (resets in ('annual')),
  earmarks_cash   boolean not null default true,
  account_id      uuid references fin_accounts(id) on delete set null,
  icon            text,
  sort_order      int not null default 0,
  next_dollar_id  text,
  created_at      timestamptz not null default now(),
  archived_at     timestamptz
);

create or replace function fin_merchant_key(merchant text, name text)
returns text language sql immutable parallel safe
as $$ select btrim(regexp_replace(lower(coalesce(nullif(merchant, ''), name, '')), '[^a-z&]+', ' ', 'g')) $$;

-- Payments between people (Venmo, Zelle). Mirrors isP2P() in shared/money.ts; a test holds them together.
create or replace function fin_is_p2p(merchant text, name text, plaid_primary text)
returns boolean language sql immutable parallel safe
as $$
  select coalesce(merchant, '') ~ '"[^"]*"\s*$'
      or coalesce(name, '') ~ '"[^"]*"\s*$'
      or (coalesce(merchant, '') || ' ' || coalesce(name, '')) ~* 'zelle money (sent|received)'
      or (coalesce(plaid_primary, '') in ('TRANSFER_IN', 'TRANSFER_OUT')
          and coalesce(nullif(merchant, ''), name, '') ~ '^[A-Za-z][A-Za-z''.-]*( [A-Za-z][A-Za-z''.-]*){1,3}$'
          and coalesce(nullif(merchant, ''), name, '') !~* '\m(bank|credit|union|deposit|withdrawal|transfer|payroll|venmo|paypal|zelle|capital|morgan|stanley|fidelity|schwab|vanguard|robinhood|etrade|wealthfront|betterment|coinbase|chase|wells|fargo|citi|ally|discover|amex|american|express|sofi|marcus|navy|federal|interest|cashout|cash|apple|payment|pmt|pymt|ach|external|online|mobile|direct|trust|savings|checking|standard|instant|intrst|int|pymnt|dividend|div|refund|rebate|reward|bonus|fee|tax|irs|treasury)\M')
$$;

create table if not exists fin_trips (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default fin_owner(),
  name        text not null check (length(btrim(name)) between 1 and 60),
  icon        text not null default '✈️',
  start_date  date not null,
  end_date    date not null,
  budget      numeric(12,2) check (budget is null or budget >= 0),
  fund_id     uuid references fin_goals(id) on delete set null,
  closed_at   timestamptz,
  created_at  timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists fin_trips_user on fin_trips (user_id, start_date desc);
create unique index if not exists fin_trips_fund on fin_trips (fund_id);

create table if not exists fin_transactions (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null default fin_owner(),
  account_id               uuid not null references fin_accounts(id) on delete cascade,
  plaid_transaction_id     text not null unique,
  pending_transaction_id   text,
  date                     date not null,
  authorized_date          date,
  amount                   numeric(14,2) not null,   -- Plaid's sign: positive is money out
  merchant                 text,
  name                     text,
  plaid_category_primary   text,
  plaid_category_detailed  text,
  pending                  boolean not null default false,
  is_transfer              boolean not null default false,
  notes                    text,
  removed_at               timestamptz,
  source                   text not null default 'plaid' check (source in ('plaid', 'csv')),
  merchant_key             text generated always as (fin_merchant_key(merchant, name)) stored,
  p2p                      boolean generated always as (fin_is_p2p(merchant, name, plaid_category_primary)) stored,
  category_id              uuid references fin_categories(id) on delete set null,
  category_source          text check (category_source in ('rule', 'plaid', 'llm', 'user', 'import')),
  needs_review             boolean not null default false,
  categorized_at           timestamptz,
  transfer_pair_id         uuid references fin_transactions(id) on delete set null,
  transfer_source          text check (transfer_source in ('auto', 'user')),
  goal_id                  uuid references fin_goals(id) on delete set null,
  from_fund                boolean not null default false,
  trip_id                  uuid references fin_trips(id) on delete set null,
  city                     text,
  region                   text,
  created_at               timestamptz not null default now()
);
create index if not exists fin_transactions_date on fin_transactions (user_id, date desc) where removed_at is null;
create index if not exists fin_transactions_account on fin_transactions (account_id, date desc) where removed_at is null;
create index if not exists fin_transactions_review on fin_transactions (user_id) where needs_review and removed_at is null;
create index if not exists fin_transactions_uncategorized on fin_transactions (user_id) where categorized_at is null and removed_at is null;
create index if not exists fin_transactions_merchant on fin_transactions (user_id, merchant_key);
create index if not exists fin_transactions_trip on fin_transactions (trip_id) where trip_id is not null;
create index if not exists fin_transactions_pending_id on fin_transactions (pending_transaction_id) where pending_transaction_id is not null;

create table if not exists fin_goal_entries (
  id              uuid primary key default gen_random_uuid(),
  goal_id         uuid not null references fin_goals(id) on delete cascade,
  user_id         uuid not null default fin_owner(),
  date            date not null,
  amount          numeric(12,2) not null check (amount <> 0),
  opening         boolean not null default false,
  transaction_id  uuid references fin_transactions(id) on delete cascade,
  next_dollar_id  text,
  created_at      timestamptz not null default now()
);
create index if not exists fin_goal_entries_goal on fin_goal_entries (goal_id, date desc);
create unique index if not exists fin_goal_entries_tx on fin_goal_entries (transaction_id);

create table if not exists fin_trip_budgets (
  trip_id      uuid not null references fin_trips(id) on delete cascade,
  category_id  uuid not null references fin_categories(id) on delete cascade,
  user_id      uuid not null default fin_owner(),
  amount       numeric(12,2) not null check (amount >= 0),
  primary key (trip_id, category_id)
);

create table if not exists fin_balance_snapshots (
  account_id  uuid not null references fin_accounts(id) on delete cascade,
  as_of       date not null,
  user_id     uuid not null default fin_owner(),
  current     numeric(14,2),
  available   numeric(14,2),
  primary key (account_id, as_of)
);

create table if not exists fin_holdings (
  account_id     uuid not null references fin_accounts(id) on delete cascade,
  security_id    text not null,
  as_of          date not null,
  user_id        uuid not null default fin_owner(),
  ticker         text,
  name           text,
  security_type  text,
  quantity       numeric(18,6) not null,
  price          numeric(14,4),
  price_as_of    date,
  value          numeric(14,2),
  cost_basis     numeric(14,2),
  is_cash        boolean not null default false,
  primary key (account_id, security_id, as_of)
);

-- Liabilities (/liabilities/get): one row per card or loan, replaced on each read. Every field may be null.
create table if not exists fin_liabilities (
  account_id              uuid primary key references fin_accounts(id) on delete cascade,
  user_id                 uuid not null default fin_owner(),
  kind                    text not null check (kind in ('credit', 'student', 'mortgage', 'loan', 'line_of_credit')),
  purchase_apr            numeric(7,3),
  aprs                    jsonb,
  interest_rate           numeric(7,3),
  minimum_payment         numeric(14,2),
  next_payment_due_date   date,
  last_payment_amount     numeric(14,2),
  last_payment_date       date,
  last_statement_balance  numeric(14,2),
  is_overdue              boolean,
  origination_principal   numeric(14,2),
  maturity_date           date,
  updated_at              timestamptz not null default now()
);

create table if not exists fin_sync_runs (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default fin_owner(),
  item_id      uuid not null references fin_items(id) on delete cascade,
  started_at   timestamptz not null default now(),
  trigger      text,
  duration_ms  int,
  added        int not null default 0,
  modified     int not null default 0,
  removed      int not null default 0,
  holdings     int not null default 0,
  ok           boolean not null,
  error        text,
  request_id   text
);
create index if not exists fin_sync_runs_item on fin_sync_runs (item_id, started_at desc);

-- Plaid Link's funnel, for debugging a bank that won't connect: link_session_id is what Plaid support asks for.
create table if not exists fin_link_events (
  id               uuid primary key default gen_random_uuid(),
  at               timestamptz not null default now(),
  link_session_id  text,
  event            text not null,
  institution_id   text,
  institution_name text,
  error_type       text,
  error_code       text,
  request_id       text
);
create index if not exists fin_link_events_at on fin_link_events (at desc);

-- Webhooks Plaid sent, kept briefly for debugging (the payload carries no tokens).
create table if not exists fin_webhooks (
  id            uuid primary key default gen_random_uuid(),
  at            timestamptz not null default now(),
  item_id       text,
  webhook_type  text,
  webhook_code  text,
  verified      boolean not null,
  handled       text
);

-- ── Functions the app calls ─────────────────────────────────────────────────

-- Recategorize one transaction and teach the merchant rule; the merchant's other rows follow unless filed by hand.
create or replace function fin_recategorize(p_transaction uuid, p_category uuid)
returns int language plpgsql as $$
declare
  v_key text;
  v_p2p boolean;
  v_count int;
begin
  select merchant_key, p2p into v_key, v_p2p from fin_transactions where id = p_transaction;
  if not found then raise exception 'No such transaction'; end if;

  update fin_transactions
     set category_id = p_category, category_source = 'user', needs_review = false, categorized_at = now()
   where id = p_transaction;

  if p_category is null or v_p2p or coalesce(v_key, '') = '' then return 1; end if;

  insert into fin_rules (kind, match, category_id, source, updated_at)
  values ('merchant', v_key, p_category, 'user', now())
  on conflict (user_id, kind, match) do update set category_id = excluded.category_id, source = 'user', updated_at = now();

  update fin_transactions
     set category_id = p_category, category_source = 'rule', needs_review = false, categorized_at = now()
   where merchant_key = v_key and id <> p_transaction
     and removed_at is null and not is_transfer and not p2p
     and coalesce(category_source, '') <> 'user';
  get diagnostics v_count = row_count;
  return v_count + 1;
end $$;

-- Tag a transaction to a goal. A tagged transfer is a contribution; a purchase "from fund" draws the fund down.
create or replace function fin_tag_transaction(p_transaction uuid, p_goal uuid, p_from_fund boolean)
returns int language plpgsql as $$
declare
  t fin_transactions;
  v_amount numeric;
begin
  select * into t from fin_transactions where id = p_transaction;
  if not found then raise exception 'No such transaction'; end if;

  delete from fin_goal_entries where transaction_id = p_transaction;
  update fin_transactions set goal_id = p_goal, from_fund = p_goal is not null and coalesce(p_from_fund, false) where id = p_transaction;
  if p_goal is null then return 0; end if;

  v_amount := case when p_from_fund then -t.amount else abs(t.amount) end;
  if v_amount = 0 then return 0; end if;
  insert into fin_goal_entries (goal_id, date, amount, transaction_id)
  values (p_goal, t.date, v_amount, p_transaction);
  return 1;
end $$;

-- CSV rows for one account. Rows on or after the account's first Plaid date are skipped as overlap.
create or replace function fin_import_csv(p_account uuid, p_rows jsonb)
returns jsonb language plpgsql as $$
declare
  v_cutoff date;
  v_total int := jsonb_array_length(coalesce(p_rows, '[]'::jsonb));
  v_before int;
  v_inserted int;
begin
  if not exists (select 1 from fin_accounts where id = p_account) then raise exception 'No such account'; end if;
  select min(date) into v_cutoff from fin_transactions where account_id = p_account and source = 'plaid';

  with r as (
    select * from jsonb_to_recordset(p_rows) as x(id text, date date, authorized_date date, amount numeric, merchant text, name text,
                                                   plaid_category_primary text, plaid_category_detailed text)
  ), keep as (
    select * from r where (v_cutoff is null or date < v_cutoff) and id like 'csv:' || p_account::text || ':%' and amount is not null and date is not null
  ), ins as (
    insert into fin_transactions (account_id, plaid_transaction_id, date, authorized_date, amount, merchant, name,
                                  plaid_category_primary, plaid_category_detailed, pending, source)
    select p_account, id, date, authorized_date, round(amount, 2), merchant, name, plaid_category_primary, plaid_category_detailed, false, 'csv'
    from keep
    on conflict (plaid_transaction_id) do nothing
    returning 1
  )
  select (select count(*) from keep), (select count(*) from ins) into v_before, v_inserted;

  return jsonb_build_object('rows', v_total, 'inserted', v_inserted, 'already_there', v_before - v_inserted,
                            'overlap_skipped', v_total - v_before, 'plaid_starts', v_cutoff);
end $$;

-- ── Trips ───────────────────────────────────────────────────────────────────

create or replace function fin_trips_check_fund()
returns trigger language plpgsql as $$
begin
  if new.fund_id is not null and not exists (select 1 from fin_goals where id = new.fund_id and type = 'fund') then
    raise exception 'A trip links only to one of your funds';
  end if;
  return new;
end $$;
drop trigger if exists fin_trips_check_fund on fin_trips;
create trigger fin_trips_check_fund before insert or update of fund_id on fin_trips
  for each row execute function fin_trips_check_fund();

create or replace function fin_trip_undraw(p_fund uuid, p_rows uuid[])
returns void language plpgsql as $$
begin
  if p_fund is null then return; end if;
  delete from fin_goal_entries where goal_id = p_fund and transaction_id = any(p_rows);
  update fin_transactions set goal_id = null, from_fund = false where id = any(p_rows) and (goal_id = p_fund or goal_id is null);
end $$;

create or replace function fin_trip_draw(p_fund uuid, p_rows uuid[])
returns void language plpgsql as $$
begin
  if p_fund is null then return; end if;
  select coalesce(array_agg(id), '{}') into p_rows from fin_transactions where id = any(p_rows) and not is_transfer;
  delete from fin_goal_entries where transaction_id = any(p_rows);
  update fin_transactions set goal_id = p_fund, from_fund = true where id = any(p_rows);
  insert into fin_goal_entries (goal_id, date, amount, transaction_id)
  select p_fund, t.date, -t.amount, t.id from fin_transactions t where t.id = any(p_rows) and t.amount <> 0;
end $$;

create or replace function fin_trips_fund_changed()
returns trigger language plpgsql as $$
declare v_rows uuid[];
begin
  if new.fund_id is not distinct from old.fund_id then return new; end if;
  if old.closed_at is not null then
    if new.fund_id is null then return new; end if;
    raise exception 'This trip is closed; its fund was released';
  end if;
  select coalesce(array_agg(id), '{}') into v_rows from fin_transactions where trip_id = new.id;
  perform fin_trip_undraw(old.fund_id, v_rows);
  perform fin_trip_draw(new.fund_id, v_rows);
  return new;
end $$;
drop trigger if exists fin_trips_fund_changed on fin_trips;
create trigger fin_trips_fund_changed after update of fund_id on fin_trips
  for each row execute function fin_trips_fund_changed();

create or replace function fin_trips_before_delete()
returns trigger language plpgsql as $$
declare v_rows uuid[];
begin
  if old.closed_at is null and old.fund_id is not null then
    select coalesce(array_agg(id), '{}') into v_rows from fin_transactions where trip_id = old.id;
    perform fin_trip_undraw(old.fund_id, v_rows);
  end if;
  return old;
end $$;
drop trigger if exists fin_trips_before_delete on fin_trips;
create trigger fin_trips_before_delete before delete on fin_trips
  for each row execute function fin_trips_before_delete();

create or replace function fin_tag_trip(p_transactions uuid[], p_trip uuid, p_untag boolean default false)
returns int language plpgsql as $$
declare
  v_trip fin_trips;
  r record;
  v_rows uuid[];
  v_count int := 0;
begin
  if p_trip is not null then
    select * into v_trip from fin_trips where id = p_trip;
    if not found then raise exception 'No such trip'; end if;
  elsif not coalesce(p_untag, false) then
    raise exception 'Pick a trip';
  end if;

  for r in
    select o.id as trip_id, o.fund_id, o.closed_at, array_agg(t.id) as rows
    from fin_transactions t join fin_trips o on o.id = t.trip_id
    where t.id = any(p_transactions)
      and (case when coalesce(p_untag, false) then p_trip is null or t.trip_id = p_trip else t.trip_id <> p_trip end)
    group by o.id, o.fund_id, o.closed_at
  loop
    if r.closed_at is null then perform fin_trip_undraw(r.fund_id, r.rows); end if;
    update fin_transactions set trip_id = null where id = any(r.rows);
    if coalesce(p_untag, false) then v_count := v_count + cardinality(r.rows); end if;
  end loop;
  if coalesce(p_untag, false) then return v_count; end if;

  select coalesce(array_agg(id), '{}') into v_rows from fin_transactions
   where id = any(p_transactions) and not is_transfer and trip_id is distinct from p_trip;
  update fin_transactions set trip_id = p_trip where id = any(v_rows);
  if v_trip.closed_at is null then perform fin_trip_draw(v_trip.fund_id, v_rows); end if;
  return cardinality(v_rows);
end $$;

create or replace function fin_close_trip(p_trip uuid, p_today date)
returns numeric language plpgsql as $$
declare
  v_trip fin_trips;
  v_left numeric := 0;
begin
  select * into v_trip from fin_trips where id = p_trip for update;
  if not found then raise exception 'No such trip'; end if;
  if v_trip.closed_at is not null then raise exception 'This trip is already closed'; end if;

  if v_trip.fund_id is not null then
    select coalesce(sum(amount), 0) into v_left from fin_goal_entries where goal_id = v_trip.fund_id;
    if v_left > 0 then
      insert into fin_goal_entries (goal_id, date, amount) values (v_trip.fund_id, p_today, -v_left);
    end if;
    update fin_goals set archived_at = coalesce(archived_at, now()) where id = v_trip.fund_id;
  end if;
  update fin_trips set closed_at = now() where id = p_trip;
  return greatest(v_left, 0);
end $$;

-- Links every unlinked card to the account its latest paired payment came from. Run after each sync.
create or replace function fin_link_card_payers()
returns int language plpgsql as $$
declare v_count int;
begin
  update fin_accounts c set paid_from = x.payer
    from (
      select distinct on (t.account_id) t.account_id as card, o.account_id as payer
      from fin_transactions t
      join fin_transactions o on o.id = t.transfer_pair_id
      join fin_accounts p on p.id = o.account_id
      where t.removed_at is null and o.removed_at is null
        and t.amount < 0 and p.kind in ('checking', 'savings')
      order by t.account_id, t.date desc
    ) x
   where c.id = x.card and c.kind = 'credit' and c.paid_from is null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
`
