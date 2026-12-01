-- A patching plan can be handled by a group, not only by a person.
--
-- "L2 support handles patching on these servers this week" is how the work is
-- actually arranged; naming one individual means the plan is nobody's the moment
-- that person is on leave, and the register quietly says "handled by X" while X
-- is at home. So the handler slot accepts either a person or a group from
-- Users & Groups, and membership is read from the group at the time of the
-- question rather than copied onto the plan — moving someone into L2 support
-- should not require re-saving last month's plans.
--
-- Authorisation follows the same idea: whoever may change a plan is its creator,
-- leadership, the named handler, or a member of the handling group.

alter table public.patch_schedules
  add column if not exists handler_kind text not null default 'user',
  add column if not exists handler_group_id uuid references public.user_groups (id) on delete set null;

alter table public.patch_schedules
  drop constraint if exists patch_schedules_handler_kind_check;

alter table public.patch_schedules
  add constraint patch_schedules_handler_kind_check check (handler_kind in ('user', 'group'));

-- One handler, stated once: a person or a group, never both.
alter table public.patch_schedules
  drop constraint if exists patch_schedules_handler_exclusive_check;

alter table public.patch_schedules
  add constraint patch_schedules_handler_exclusive_check check (
    (handler_kind = 'group' and handler_group_id is not null and handler_id is null)
    or (handler_kind = 'user' and handler_group_id is null)
  ) not valid;

drop policy if exists patch_schedules_update on public.patch_schedules;

create policy patch_schedules_update on public.patch_schedules
  for update to authenticated
  using (
    created_by = auth.uid()
    or handler_id = auth.uid()
    or public.is_leadership()
    or exists (
      select 1
      from public.user_group_members m
      where m.group_id = patch_schedules.handler_group_id
        and m.user_id = auth.uid()
    )
  )
  with check (
    created_by = auth.uid()
    or handler_id = auth.uid()
    or public.is_leadership()
    or exists (
      select 1
      from public.user_group_members m
      where m.group_id = patch_schedules.handler_group_id
        and m.user_id = auth.uid()
    )
  );

-- The handler argument changes, so the old signature has to go: PostgREST resolves
-- an RPC by name and argument names, and two overloads of one name is an
-- ambiguity it answers with an error rather than a guess.
drop function if exists public.save_patch_schedule(
  text, text, integer, integer, date, uuid, text, text, text, jsonb
);

create or replace function public.save_patch_schedule(
  p_endpoint_id text,
  p_endpoint_name text,
  p_missing_count integer,
  p_other_count integer,
  p_planned_date date,
  p_handler_kind text,
  p_handler_id uuid,
  p_handler_group_id uuid,
  p_handler_name text,
  p_note text,
  p_created_by_name text,
  p_approvers jsonb
) returns setof public.patch_schedules
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_plan public.patch_schedules;
  v_leadership boolean := public.is_leadership();
  v_id text;
  v_kind text := coalesce(nullif(p_handler_kind, ''), 'user');
  v_person uuid;
  v_group uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to plan patching.' using errcode = '42501';
  end if;

  if v_kind not in ('user', 'group') then
    raise exception 'Choose the IT member or the group that handles the patching.'
      using errcode = '22023';
  end if;

  if v_kind = 'group' then
    v_group := p_handler_group_id;
    v_person := null;
    if v_group is null then
      raise exception 'Choose the group that handles the patching.' using errcode = '22023';
    end if;
  else
    v_person := p_handler_id;
    v_group := null;
    if v_person is null then
      raise exception 'Choose the IT member who handles the patching.' using errcode = '22023';
    end if;
  end if;

  if coalesce(jsonb_array_length(p_approvers), 0) = 0 then
    raise exception 'A plan needs at least one approver.' using errcode = '22023';
  end if;

  select * into v_plan
  from public.patch_schedules
  where endpoint_id = p_endpoint_id
  limit 1;

  if v_plan.id is null then
    loop
      v_id := 'PS-' || nextval('public.patch_schedule_seq');
      exit when not exists (select 1 from public.patch_schedules where id = v_id);
    end loop;

    insert into public.patch_schedules (
      id, endpoint_id, endpoint_name, missing_count, other_count, planned_date,
      handler_kind, handler_id, handler_group_id, handler_name, note,
      created_by, created_by_name, outcome, outcome_by_name, outcome_at
    ) values (
      v_id, p_endpoint_id, p_endpoint_name, coalesce(p_missing_count, 0), coalesce(p_other_count, 0),
      p_planned_date, v_kind, v_person, v_group, coalesce(p_handler_name, ''),
      coalesce(p_note, ''), v_uid, coalesce(nullif(p_created_by_name, ''), ''),
      'pending', '', null
    )
    returning * into v_plan;
  else
    if not (
      v_leadership
      or v_plan.created_by = v_uid
      or v_plan.handler_id = v_uid
      or (
        v_plan.handler_group_id is not null
        and exists (
          select 1
          from public.user_group_members m
          where m.group_id = v_plan.handler_group_id and m.user_id = v_uid
        )
      )
    ) then
      raise exception 'Only the plan creator, its handler or leadership can change this plan.'
        using errcode = '42501';
    end if;

    update public.patch_schedules set
      endpoint_name = p_endpoint_name,
      missing_count = coalesce(p_missing_count, 0),
      other_count = coalesce(p_other_count, 0),
      planned_date = p_planned_date,
      handler_kind = v_kind,
      handler_id = v_person,
      handler_group_id = v_group,
      handler_name = coalesce(p_handler_name, ''),
      note = coalesce(p_note, ''),
      -- A changed plan has to be signed off again.
      outcome = 'pending',
      outcome_by_name = '',
      outcome_at = null
    where id = v_plan.id
    returning * into v_plan;

    delete from public.patch_schedule_approvers where schedule_id = v_plan.id;
  end if;

  insert into public.patch_schedule_approvers (schedule_id, approver_id, approver_name)
  select v_plan.id, a.id, coalesce(a.name, '')
  from jsonb_to_recordset(p_approvers) as a(id uuid, name text)
  on conflict (schedule_id, approver_id) do update set approver_name = excluded.approver_name;

  return next v_plan;

exception
  when foreign_key_violation then
    raise exception 'The IT member, the group or one of the approvers no longer exists. Choose them again from the list.'
      using errcode = '22023';
  when check_violation then
    raise exception 'The register rejected these values: the endpoint name must be 2 to 200 characters and the patch counts cannot be negative.'
      using errcode = '22023';
  when datetime_field_overflow or invalid_datetime_format then
    raise exception 'That planned date is not a date the register can store.'
      using errcode = '22023';
  when numeric_value_out_of_range then
    raise exception 'One of the numbers sent with the plan was out of range.' using errcode = '22023';
end $$;

revoke all on function public.save_patch_schedule(
  text, text, integer, integer, date, text, uuid, uuid, text, text, text, jsonb
) from public;

grant execute on function public.save_patch_schedule(
  text, text, integer, integer, date, text, uuid, uuid, text, text, text, jsonb
) to authenticated, service_role;

notify pgrst, 'reload schema';
