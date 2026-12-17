-- Drift database. Works on plain PostgreSQL 13+ and on Supabase (paste it into the SQL editor).
-- session_id holds a one-way hash made by the backend, never the raw value the browser sent.

create table if not exists public.business_profiles (
  id            uuid primary key default gen_random_uuid(),
  session_id    text not null,
  business_type text not null check (business_type in ('cafe', 'retail_shop', 'salon_service', 'fitness_studio', 'other')),
  inputs_json   jsonb not null,
  created_at    timestamptz not null default now(),
  -- One profile per business type in a session. Saving again updates it.
  unique (session_id, business_type)
);

create table if not exists public.saved_scenarios (
  id                   uuid primary key default gen_random_uuid(),
  session_id           text not null,
  plan_label           text not null,
  inputs_json          jsonb not null,
  net_daily_profit     numeric not null,
  optimal_daily_profit numeric not null,
  drift_gap            numeric not null,
  created_at           timestamptz not null default now()
);
create index if not exists saved_scenarios_session_idx on public.saved_scenarios (session_id, created_at);

create table if not exists public.bot_messages (
  id                   uuid primary key default gen_random_uuid(),
  session_id           text not null,
  bot_id               text not null check (bot_id in ('finance_bot', 'analyst_bot', 'marketing_bot', 'ops_bot', 'risk_bot',
                                                       'supply_chain_bot', 'cx_bot', 'cfo_bot')),
  -- The backend strips the business name, emails and phone numbers first, but owners can still type other names.
  user_message         text not null,
  bot_reply            text not null,
  inputs_snapshot_json jsonb not null,
  created_at           timestamptz not null default now()
);
create index if not exists bot_messages_session_idx on public.bot_messages (session_id, created_at);

create table if not exists public.decision_briefs (
  id         uuid primary key default gen_random_uuid(),
  session_id text not null,
  verdict    text not null check (verdict in ('approve', 'revise', 'caution')),
  memo_json  jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists decision_briefs_session_idx on public.decision_briefs (session_id, created_at);

create table if not exists public.calendar_events (
  id         text primary key,
  session_id text not null,
  date       date not null,
  title      text not null,
  category   text not null check (category in ('revenue', 'payroll', 'rent', 'supplier', 'marketing', 'decision')),
  amount     numeric not null default 0,
  notes      text not null default '',
  source     text not null default 'manual' check (source in ('manual', 'simulator', 'brief')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calendar_events_session_date_idx on public.calendar_events (session_id, date);

-- Supabase serves the public schema to anyone with the project's public key. Row level security with no
-- policies shuts that door. The backend connects as the tables' owner, so it still has access.
alter table public.business_profiles enable row level security;
alter table public.saved_scenarios   enable row level security;
alter table public.bot_messages      enable row level security;
alter table public.decision_briefs   enable row level security;
alter table public.calendar_events   enable row level security;

-- Drift-Bench export: each session's decisions in order, with how far each step moved the gap.
-- Kept outside the public schema, so Supabase does not serve it. plan_label is left out: owners can type anything there.
create schema if not exists drift_private;
create or replace view drift_private.drift_bench_trajectories as
select
  session_id,
  row_number() over w as step,
  inputs_json,
  net_daily_profit,
  optimal_daily_profit,
  drift_gap,
  drift_gap - lag(drift_gap) over w as drift_gap_change,
  created_at
from public.saved_scenarios
window w as (partition by session_id order by created_at, id);

-- Which bot each session asked, and the numbers it had at the time. Message text is left out of the export.
create or replace view drift_private.drift_bench_bot_questions as
select session_id, bot_id, inputs_snapshot_json, created_at
from public.bot_messages;
