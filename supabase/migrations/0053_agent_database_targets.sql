-- Database credentials an agent uses to read billing from SQL Server and MySQL.
--
-- The agent on a box cannot be configured only from the box: a POS estate has
-- several servers, and the person who knows the credentials sits in the portal.
-- So the credential lives here — one row per named connection, several per
-- agent — and reaches the machine on its next check-in. The agent keeps only
-- what the portal sends plus its own bootstrap (API URL and key), which is what
-- makes "change the password in the portal" a two-minute job instead of a site
-- visit.
--
-- The password is never stored in clear: `password_enc` is AES-256-GCM sealed
-- with `AGENT_SECRET_KEY` (falling back to `AUTH_SECRET`) in the portal's
-- environment, and only decrypted for a request that already proved it holds
-- that agent's key. Losing the key means re-entering passwords, not leaking
-- them: the ciphertext is useless without it.

create table if not exists public.agent_database_targets (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.server_agents (id) on delete cascade,
  /** What the portal calls this connection, e.g. "Ajfan POS — primary". */
  name text not null,
  engine text not null check (engine in ('sqlserver', 'mysql')),
  host text not null,
  port integer not null check (port between 1 and 65535),
  username text not null,
  password_enc text not null,
  /** Databases to read; empty means every user database the login can see. */
  databases text[] not null default '{}',
  lookback_days integer not null default 7 check (lookback_days between 1 and 90),
  /** Table and column names differ per POS build; empty means the defaults. */
  sale_table text,
  store_table text,
  store_col text,
  bill_date_col text,
  bill_time_col text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agent_id, name)
);

create index if not exists agent_database_targets_agent
  on public.agent_database_targets (agent_id);

-- Billing is heavier than a heartbeat, so it has its own interval. Portal-owned,
-- like everything else about the schedule.
alter table public.server_agents
  add column if not exists billing_interval_seconds integer not null default 3600
    check (billing_interval_seconds between 300 and 86400);

alter table public.agent_database_targets enable row level security;

-- The same pair that may change an agent's interval and window owns its
-- credentials: IT manager and the platform owner.
drop policy if exists "agent_database_targets managed by IT managers"
  on public.agent_database_targets;
create policy "agent_database_targets managed by IT managers"
  on public.agent_database_targets for all
  to authenticated
  using (public.can_manage_agents())
  with check (public.can_manage_agents());

-- The agent itself reads its targets through the ingest route with the service
-- role, after its API key has been checked — not through RLS.
