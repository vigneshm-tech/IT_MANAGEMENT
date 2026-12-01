-- Saving a patching plan, in one statement.
--
-- The register used to save a plan with three round trips: update the plan,
-- delete its approvers, insert the new ones. The middle step was written against
-- a policy that only leadership may delete approver rows, while the outer action
-- let the plan's handler or creator edit the plan — so an IT engineer rescheduling
-- their own server had the delete silently match nothing (row-level security
-- returns no error, just no rows), and the insert then hit the primary key it was
-- supposed to replace. The person saw "The plan could not be saved." and nothing
-- else, because a duplicate-key error from PostgREST is not a sentence anyone can
-- act on.
--
-- Two changes:
--
--   1. `save_patch_schedule` does the whole save in one SECURITY DEFINER call, so
--      there is no window in which a plan has no approvers and no ordering that
--      depends on which policy happens to allow which statement. Authorisation is
--      explicit and identical to the old policies: leadership, the plan's creator
--      or its handler may change it; anyone signed in may create one for
--      themselves as creator.
--   2. The delete policy itself is widened to the same people, because a rule that
--      lets you edit a plan but not remove the approver you are replacing is the
--      rule that caused this.

drop policy if exists patch_approvers_delete on public.patch_schedule_approvers;

create policy patch_approvers_delete on public.patch_schedule_approvers
  for delete to authenticated
  using (
    public.is_leadership()
    or exists (
      select 1
      from public.patch_schedules s
      where s.id = patch_schedule_approvers.schedule_id
        and (s.created_by = auth.uid() or s.handler_id = auth.uid())
    )
  );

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
    insert into public.patch_schedules (
      endpoint_id, endpoint_name, missing_count, other_count, planned_date,
      handler_id, handler_name, note, created_by, created_by_name,
      outcome, outcome_by_name, outcome_at
    ) values (
      p_endpoint_id, p_endpoint_name, coalesce(p_missing_count, 0), coalesce(p_other_count, 0),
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
end $$;

revoke all on function public.save_patch_schedule(
  text, text, integer, integer, date, uuid, text, text, text, jsonb
) from public;

grant execute on function public.save_patch_schedule(
  text, text, integer, integer, date, uuid, text, text, text, jsonb
) to authenticated, service_role;
