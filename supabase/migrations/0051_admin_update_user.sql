-- Edit an existing account from Users & Groups.
--
-- Adding a person was possible; changing them was not. Fixing a typo in a
-- designation, moving somebody to another access level, correcting their
-- employee ID or giving them a different task window all meant deleting the
-- account and creating it again — which loses the id that every task, ticket
-- and audit row points at.
--
-- The email address is deliberately not editable here: it is the identity the
-- auth provider holds and the key every session is issued against. Changing it
-- is a different operation (re-invite), not a form field.
--
-- Same guard as the rest of the administration functions: only a super admin
-- may edit, and the super admin account itself cannot be edited — a role change
-- on that account would lock the workspace out of its own administration.

create or replace function public.admin_update_user(
  p_user uuid,
  p_full_name text,
  p_title text,
  p_role public.app_role,
  p_employee_id text,
  p_task_window_start time default null,
  p_task_window_end time default null,
  p_group_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  display_name text := coalesce(nullif(trim(p_full_name), ''), 'Employee');
  employee text := nullif(trim(p_employee_id), '');
begin
  if public.current_app_role() is distinct from 'super_admin' then
    raise exception 'Only a super admin can edit users.' using errcode = '42501';
  end if;

  if char_length(display_name) < 2 then
    raise exception 'Enter the employee name.' using errcode = '22023';
  end if;

  if p_role = 'super_admin' then
    raise exception 'The super admin role cannot be assigned.' using errcode = '22023';
  end if;

  if employee is null or char_length(employee) < 2 then
    raise exception 'Enter the employee ID.' using errcode = '22023';
  end if;

  if (p_task_window_start is null) <> (p_task_window_end is null) then
    raise exception 'The task module window needs both a start and an end time.' using errcode = '22023';
  end if;

  if p_task_window_start is not null and p_task_window_start >= p_task_window_end then
    raise exception 'The task module window must end after it starts.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.profiles
     where id = p_user and role = 'super_admin'
  ) then
    raise exception 'The super admin account cannot be edited.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.profiles
     where upper(btrim(employee_id)) = upper(employee)
       and id <> p_user
  ) then
    raise exception 'An account already uses this employee ID.' using errcode = '23505';
  end if;

  if p_group_id is not null and not exists (
    select 1 from public.user_groups where id = p_group_id
  ) then
    raise exception 'That access group no longer exists.' using errcode = 'P0002';
  end if;

  update public.profiles
     set full_name = display_name,
         title = nullif(trim(p_title), ''),
         role = p_role,
         employee_id = employee,
         task_window_start = p_task_window_start,
         task_window_end = p_task_window_end,
         updated_at = now()
   where id = p_user;

  if not found then
    raise exception 'That account no longer exists.' using errcode = 'P0002';
  end if;

  -- One access group per person in this workspace, so the edit replaces the
  -- memberships rather than adding a second one behind the administrator.
  if p_group_id is not null then
    delete from public.user_group_members
     where user_id = p_user
       and group_id <> p_group_id;

    insert into public.user_group_members (group_id, user_id)
    values (p_group_id, p_user)
    on conflict do nothing;
  end if;

  -- Keep the auth metadata in step, so a re-issued session carries the new name
  -- and role before the profile row is read again.
  update auth.users
     set raw_user_meta_data = raw_user_meta_data
       || jsonb_build_object(
            'full_name', display_name,
            'title', coalesce(trim(p_title), ''),
            'role', p_role::text,
            'employee_id', employee
          ),
         updated_at = now()
   where id = p_user;
end $$;

revoke all on function public.admin_update_user(
  uuid, text, text, public.app_role, text, time, time, uuid
) from public;
grant execute on function public.admin_update_user(
  uuid, text, text, public.app_role, text, time, time, uuid
) to authenticated;
