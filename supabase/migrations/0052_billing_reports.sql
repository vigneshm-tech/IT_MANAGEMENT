-- Database and store billing report, posted by a PowerShell script.
--
-- POS support answers one question several times a day: which stores have
-- stopped billing? The answer only exists on the SQL Servers, and the portal
-- cannot dial into a customer network — so a scheduled script collects it and
-- posts one snapshot: a row per database, then that database's stores with
-- today's and yesterday's bill counts.
--
-- The newest snapshot is the truth, so a post *replaces* the previous one. That
-- is why there is one table with three jsonb arrays instead of four tables of
-- rows: the page draws the whole picture at once, "today" and "yesterday" are
-- already in the payload, and there is nothing to reconcile between posts. A
-- history table can be added later without changing this contract — it would
-- keep copies of this row, not replace it.

create table if not exists public.billing_reports (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  /** The day the counts belong to, as the script printed it. */
  report_date date,
  /** When the script finished collecting, exactly as it printed it. */
  generated_at text,
  /** Server names the script covered, in the order it visited them. */
  servers jsonb not null default '[]'::jsonb,
  /** Days a store may go without a bill before it reads as idle. */
  lookback integer not null default 7 check (lookback between 1 and 90),
  /** Databases (or servers) that could not be read — drawn in the amber strip. */
  errors jsonb not null default '[]'::jsonb,
  /** One entry per database: host, db, sizes, paths, counts, latest bill. */
  databases jsonb not null default '[]'::jsonb,
  /** One entry per store, each carrying the host/db it belongs to. */
  stores jsonb not null default '[]'::jsonb,
  /** Kept denormalised so a reader can show the headline without the payload. */
  database_count integer not null default 0,
  store_count integer not null default 0,
  today_total integer not null default 0,
  yesterday_total integer not null default 0,
  /** The key that posted it, so a snapshot can be traced to a credential. */
  api_key_id uuid
);

create index if not exists billing_reports_received_at
  on public.billing_reports (received_at desc);

alter table public.billing_reports enable row level security;

-- Reading is open to signed-in staff: the page itself asks whether this role may
-- open IIS → Databases, and the rows are hostnames and counts, not secrets.
drop policy if exists "billing_reports readable by signed-in staff" on public.billing_reports;
create policy "billing_reports readable by signed-in staff"
  on public.billing_reports for select
  to authenticated
  using (true);

-- Nothing writes through RLS. The ingest route holds the service role and only
-- after the API key has been checked, so a signed-in person cannot forge a
-- report from the browser.
