-- Saying what went wrong when a plan cannot be saved.
--
-- The first fix (0055) made the save one statement, which removed the failure we
-- could reproduce. If a save still fails, the person reads "The plan could not
-- be saved. Please try again." and the log line is the only record — that is not
-- good enough for a register people depend on, in either direction:
--
--   * the database now raises its refusals as sentences with a rule code (22023),
--     so the action can show them verbatim;
--   * the id is taken from the sequence by hand and re-taken if it is somehow
--     already used, because a plan that cannot be created at all because the
--     sequence and the table disagree is not something a person can fix;
--   * every other constraint failure is translated here, where the constraint is
--     known, instead of surfacing as a dead end.

create or replace function public.save_patch_schedule(
  p_endpoint_id text,
  p_endpoint_name text,
  p_missing_count integer,
  p_other_count integer,
  p_planned_date date,
  p_handler_id uuid,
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
begin
  if v_uid is null then
    raise exception 'Sign in to plan patching.' using errcode = '42501';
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
      handler_id, handler_name, note, created_by, created_by_name,
      outcome, outcome_by_name, outcome_at
    ) values (
      v_id, p_endpoint_id, p_endpoint_name, coalesce(p_missing_count, 0), coalesce(p_other_count, 0),
      p_planned_date, p_handler_id, coalesce(p_handler_name, ''), coalesce(p_note, ''),
      v_uid, coalesce(nullif(p_created_by_name, ''), ''),
      'pending', '', null
    )
    returning * into v_plan;
  else
    if not (v_leadership or v_plan.created_by = v_uid or v_plan.handler_id = v_uid) then
      raise exception 'Only the plan creator, its handler or leadership can change this plan.'
        using errcode = '42501';
    end if;

    update public.patch_schedules set
      endpoint_name = p_endpoint_name,
      missing_count = coalesce(p_missing_count, 0),
      other_count = coalesce(p_other_count, 0),
      planned_date = p_planned_date,
      handler_id = p_handler_id,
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
    raise exception 'The IT member or one of the approvers is no longer an active account. Choose them again from the list.'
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
  text, text, integer, integer, date, uuid, text, text, text, jsonb
) from public;

grant execute on function public.save_patch_schedule(
  text, text, integer, integer, date, uuid, text, text, text, jsonb
) to authenticated, service_role;

-- The PostgREST cache resolves `rpc/save_patch_schedule` by signature; a body
-- change needs no reload, but a signature change made in 0055 does.
notify pgrst, 'reload schema';
