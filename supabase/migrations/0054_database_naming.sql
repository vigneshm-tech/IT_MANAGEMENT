-- The column and the scope are named for what they hold: a database report.
--
-- `billing` was the word the first draft used. It reads as a finance feature,
-- which this is not — it is the register of databases and the count of the bills
-- they processed. The routes are `/api/v1/databases/report` and
-- `/api/v1/agents/database`; the column and the scope follow.

alter table public.server_agents
  rename column billing_interval_seconds to database_interval_seconds;

-- Postgres keeps the old constraint name through a column rename, so a violated
-- check would name a column that no longer exists.
alter table public.server_agents
  rename constraint server_agents_billing_interval_seconds_check
  to server_agents_database_interval_seconds_check;

-- Existing keys keep working: an issued `billing:write` key becomes the
-- `database:write` key it always meant. Without this the rename would revoke
-- somebody's key by making its scope unknown.
update public.api_keys
   set scopes = array_replace(scopes, 'billing:write', 'database:write')
 where 'billing:write' = any (scopes);
