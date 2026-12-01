-- When someone last signed in.
--
-- The Users module has always had a "Last sign-in" line, and it has always said
-- "Not recorded": `profiles.last_login_at` was written by nobody. Not a display
-- bug — nothing ever filled the column.
--
-- Supabase Auth has been recording the answer all along in `auth.users`, which
-- the portal cannot read: that schema belongs to GoTrue and is not exposed to
-- `authenticated`. So the fact is handed over deliberately, as a function that
-- returns timestamps for the accounts the caller can already see in `profiles`
-- (no email, no password hash, no metadata), rather than by granting anyone
-- select on auth.users.
--
-- Two records, on purpose:
--
--   * `auth.users.last_sign_in_at` — when Supabase Auth last issued a session.
--     Authoritative, includes a sign-in that never reached a portal page, and it
--     already holds history from before this table was maintained.
--   * `profiles.last_login_at` — the portal's own note, written by
--     `touch_last_login()` as the sign-in completes. It survives an account
--     being deleted from Auth, and it is what a future query can trust when the
--     first is unavailable.
--
-- The directory shows whichever is newer.

create or replace function public.user_sign_ins()
returns table (user_id uuid, last_sign_in_at timestamptz, signed_up_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  -- Only the directory's audience gets the whole list; everyone else gets their
  -- own row, which they can already see in `profiles`.
  select u.id, u.last_sign_in_at, u.created_at
  from auth.users u
  where public.current_app_role() = 'super_admin'
     or u.id = auth.uid();
$$;

revoke all on function public.user_sign_ins() from public;
grant execute on function public.user_sign_ins() to authenticated, service_role;

create or replace function public.touch_last_login()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_at timestamptz := now();
begin
  if v_uid is null then
    return null;
  end if;

  update public.profiles
     set last_login_at = v_at
   where id = v_uid;

  return v_at;
end $$;

revoke all on function public.touch_last_login() from public;
grant execute on function public.touch_last_login() to authenticated, service_role;

-- Fill in what was never written, from the record that already has it. Kept as a
-- one-off in the migration rather than a trigger: the truth lives in Auth, and
-- this column is a copy.
update public.profiles p
   set last_login_at = u.last_sign_in_at
  from auth.users u
 where u.id = p.id
   and u.last_sign_in_at is not null
   and (p.last_login_at is null or p.last_login_at < u.last_sign_in_at);

notify pgrst, 'reload schema';
