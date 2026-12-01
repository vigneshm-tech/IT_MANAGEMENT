-- The patch lists behind every endpoint's counts, kept in our database.
--
-- The server sync already truncates and rewrites `action1_inventory`; this is
-- the other half of the same picture: the missing updates each endpoint has.
-- Until now the patching module asked Action1 for them while somebody waited —
-- once per endpoint, on every report render and every PDF download — which is
-- slow and can fail in the middle of a print run. A sync stores them instead,
-- and the patching module only ever reads what is stored here.
--
-- Written by the nightly job and by Sync now (service role only, in one
-- transaction: the rows are replaced, never half-written). Read by any
-- signed-in staff member: an IT register is not a secret between colleagues.

create table if not exists public.server_patch_lists (
  scope text not null default 'default',
  endpoint_id text not null,
  endpoint_name text,
  total integer not null default 0,
  updates jsonb not null default '[]'::jsonb,
  error text,
  captured_at timestamptz not null default now(),
  primary key (scope, endpoint_id)
);

alter table public.server_patch_lists enable row level security;

drop policy if exists "staff read server patch lists" on public.server_patch_lists;
create policy "staff read server patch lists"
  on public.server_patch_lists for select
  to authenticated
  using (true);

/**
 * Replaces the stored patch lists with the rows from one sync.
 *
 * `p_replace` is true when the sync covered every endpoint: the table is
 * cleared first, so an endpoint that has been retired stops appearing. A partial
 * sync (a big tenant that ran out of its time budget) passes false and only
 * upserts what it has — losing yesterday's list for an endpoint nobody managed
 * to read would be worse than one that is a day old.
 */
create or replace function public.store_server_patch_lists(
  p_rows jsonb,
  p_replace boolean default true,
  p_scope text default 'default'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  written integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server sync may write patch lists.' using errcode = '42501';
  end if;

  if coalesce(p_replace, false) then
    delete from public.server_patch_lists where scope = p_scope;
  end if;

  insert into public.server_patch_lists
    (scope, endpoint_id, endpoint_name, total, updates, error, captured_at)
  select p_scope,
         r->>'endpointId',
         nullif(r->>'endpointName', ''),
         coalesce((r->>'total')::integer, 0),
         coalesce(r->'updates', '[]'::jsonb),
         nullif(r->>'error', ''),
         now()
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r
  where coalesce(r->>'endpointId', '') <> ''
  on conflict (scope, endpoint_id) do update
    set endpoint_name = excluded.endpoint_name,
        total = excluded.total,
        updates = excluded.updates,
        error = excluded.error,
        captured_at = excluded.captured_at;

  get diagnostics written = row_count;
  return written;
end;
$$;

-- Supabase's default privileges hand EXECUTE to anon and authenticated on every
-- new function in public; the guard inside would still refuse them, but a write
-- path should not be reachable in the first place.
revoke all on function public.store_server_patch_lists(jsonb, boolean, text)
  from public, anon, authenticated;
grant execute on function public.store_server_patch_lists(jsonb, boolean, text) to service_role;

notify pgrst, 'reload schema';
