-- Server agent: one PowerShell service per Windows server reports in.
--
-- The portal cannot dial into a customer network, so collection has to be
-- agent-initiated. Each agent polls one endpoint, says who it is and what it
-- collected, and gets its orders back in the response — how long to sleep, what
-- to collect, and whether somebody pressed "Run now" in the portal. That is why
-- the interval lives here and not in a config file on the box: changing it in
-- the portal reaches the next run without touching the server.
--
-- `agent_key` is derived by the script from the machine (hostname + domain), so
-- a reinstall re-attaches to the same row instead of inventing a second one.
-- Reports are kept for a month; the newest one is what the portal draws.

create table if not exists public.server_agents (
  id uuid primary key default gen_random_uuid(),
  agent_key text not null unique,
  hostname text not null,
  domain text,
  os_name text,
  os_version text,
  agent_version text,
  /** The key that last reported — so a credential can be traced to a box. */
  api_key_id uuid,
  /** Portal-authoritative. The agent's own wish is kept beside it, not used. */
  interval_seconds integer not null default 900
    check (interval_seconds between 60 and 86400),
  reported_interval_seconds integer,
  /** Optional collection window (both null, or both set and running forwards). */
  window_start time,
  window_end time,
  enabled boolean not null default true,
  /** Set by "Run now"; cleared by the next report that carries a payload. */
  run_requested_at timestamptz,
  last_seen_at timestamptz,
  last_report_at timestamptz,
  last_status text check (last_status in ('ok', 'error')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint server_agents_window_check check (
    (window_start is null and window_end is null)
    or (window_start is not null and window_end is not null and window_start < window_end)
  )
);

create table if not exists public.server_agent_reports (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.server_agents (id) on delete cascade,
  /** The script's id for this collection, so a retry cannot double-store it. */
  report_id text not null,
  schema_version integer not null default 1,
  collected_at timestamptz not null,
  received_at timestamptz not null default now(),
  /** The headline numbers the Agents table draws without opening the payload. */
  summary jsonb not null default '{}'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  unique (agent_id, report_id)
);

create index if not exists server_agent_reports_agent_time
  on public.server_agent_reports (agent_id, received_at desc);

/* Who may change what an agent does: the IT Manager and the platform owner,
   the same pair that holds `admin` on the Servers module. */
create or replace function public.can_manage_agents()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(public.current_app_role() in ('super_admin', 'it_manager'), false);
$$;

alter table public.server_agents enable row level security;
alter table public.server_agent_reports enable row level security;

-- Reading is open to signed-in staff, like the stored Action1 snapshot: the
-- Servers module is already visible to everyone who may read it, and a list of
-- hostnames is not a secret from them.
drop policy if exists "server_agents readable by signed-in staff" on public.server_agents;
create policy "server_agents readable by signed-in staff"
  on public.server_agents for select
  to authenticated
  using (true);

drop policy if exists "server_agent_reports readable by signed-in staff"
  on public.server_agent_reports;
create policy "server_agent_reports readable by signed-in staff"
  on public.server_agent_reports for select
  to authenticated
  using (true);

-- Interval, window, enable and Run now are written from the portal, so the
-- policy is the one the actions check as well.
drop policy if exists "server_agents writable by IT managers" on public.server_agents;
create policy "server_agents writable by IT managers"
  on public.server_agents for update
  to authenticated
  using (public.can_manage_agents())
  with check (public.can_manage_agents());

-- Deleting an agent forgets it — the reports go with it.
drop policy if exists "server_agents removable by IT managers" on public.server_agents;
create policy "server_agents removable by IT managers"
  on public.server_agents for delete
  to authenticated
  using (public.can_manage_agents());

-- Nothing inserts through RLS: an agent's row is written by the ingest route
-- with the service role, after its API key has been checked.
