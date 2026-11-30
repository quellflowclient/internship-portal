-- =====================================================================
-- Individual starts and the internship working report (docs/22 §11.2, §11.3).
--   batches.kind:      'group' | 'individual'. An individual batch is a normal batch with 1–5 seats
--                      and never more than 5 open students (even with a capacity reason).
--   create_batch:      + p_kind (default 'group', so existing callers keep working).
--                      Individual codes come from the numbering scheme 'batch:individual'
--                      ({TRACK}{DUR}-{YYMM}-S{SEQ:1}, e.g. AA30-2612-S1); group codes are unchanged.
--   start_individual:  admin; creates the individual batch (5 seats) and assigns the student in one step.
--   get_work_report:   the printable working report (header, KPIs, day rows, totals). Never returns money.
--     Student: own enrolment only, only when eod_pct >= org_settings.min_eod_pct, never filled from the plan.
--     Admin:   any enrolment; filling class days without a daily report from the plan needs a reason,
--              labels those days source = 'plan' and writes an activity (who + reason).
-- =====================================================================

-- ---------- Batch kind ----------
alter table public.batches
  add column if not exists kind text not null default 'group'
    constraint batches_kind_check check (kind in ('group', 'individual'));
alter table public.batches
  add constraint batches_individual_capacity check (kind <> 'individual' or capacity between 1 and 5);
create index if not exists batches_kind_idx on public.batches (kind) where kind = 'individual';

insert into public.numbering_schemes (kind, pattern) values
  ('batch:individual', '{TRACK}{DUR}-{YYMM}-S{SEQ:1}')
on conflict (kind) do nothing;

-- An individual batch never holds more than 5 open students (a capacity reason cannot go past 5).
create or replace function public.guard_individual_seats() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; open_count int;
begin
  if new.status not in ('assigned', 'active') then return new; end if;
  if tg_op = 'UPDATE' and new.batch_id = old.batch_id and old.status in ('assigned', 'active') then return new; end if;
  select kind into k from public.batches where id = new.batch_id;
  if k is distinct from 'individual' then return new; end if;
  select count(*) into open_count from public.enrollments
   where batch_id = new.batch_id and status in ('assigned', 'active') and id <> new.id;
  if open_count >= 5 then
    raise exception 'An individual batch has at most 5 students. Use a group batch for more.';
  end if;
  return new;
end $$;
drop trigger if exists enrollments_individual_seats on public.enrollments;
create trigger enrollments_individual_seats before insert or update on public.enrollments
  for each row execute function public.guard_individual_seats();

-- ---------- create_batch: + p_kind (the old 5-argument version is replaced, not overloaded) ----------
drop function if exists public.create_batch(uuid, date, int, text, jsonb);
create function public.create_batch(
  p_course_plan uuid, p_start date, p_capacity int default 20,
  p_session_time text default null, p_schedule jsonb default '[1,2,3,4,5]'::jsonb,
  p_kind text default 'group')
returns uuid language plpgsql security definer set search_path = public as $$
declare cp record; v_kind text := coalesce(p_kind, 'group'); v_code text; b_id uuid; bp_id uuid; t_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_kind not in ('group', 'individual') then raise exception 'A batch is group or individual'; end if;
  if v_kind = 'individual' and (p_capacity is null or p_capacity not between 1 and 5) then
    raise exception 'An individual batch has 1 to 5 seats';
  end if;
  select p.id, p.duration_days, p.batch_use, c.code as course_code into cp
    from public.course_plans p join public.courses c on c.id = p.course_id
   where p.id = p_course_plan and p.active;
  if not found then raise exception 'Course plan not found or inactive'; end if;
  if cp.batch_use <> 'batches' then
    raise exception 'This plan is reference only. Set it to "Runs batches" in Plans first.';
  end if;
  v_code := public.next_code(case v_kind when 'individual' then 'batch:individual' else 'batch' end,
                             jsonb_build_object('TRACK', cp.course_code, 'DUR', cp.duration_days::text,
                                                'YYMM', to_char(p_start, 'YYMM')));
  insert into public.batches (code, course_plan_id, start_date, end_date, schedule_days, session_time, capacity, kind)
  values (v_code, p_course_plan, p_start, p_start + cp.duration_days - 1, p_schedule, p_session_time, p_capacity, v_kind)
  returning id into b_id;
  select id into t_id from public.plan_templates where course_plan_id = p_course_plan and active;
  insert into public.batch_plans (batch_id, source_template_id) values (b_id, t_id) returning id into bp_id;
  if t_id is not null then
    insert into public.batch_plan_items (batch_plan_id, seq, week, planned_date, kind, title, description, resources,
                                         duration_min, source_item_id)
    select bp_id, i.seq, i.week, public.nth_working_day(p_start, i.day_offset, p_schedule), i.kind, i.title,
           i.description, i.resources, i.duration_min, i.id
      from public.plan_template_items i where i.template_id = t_id;
  end if;
  return b_id;
end $$;

-- ---------- Start individually: individual batch + assignment in one transaction ----------
-- p_program is passed to assign_student only when assign_student accepts p_program (Programs, docs/22 §11.1).
-- Without it the argument is ignored: the program is then set where enrolments are changed.
create or replace function public.start_individual(
  p_student uuid, p_course_plan uuid, p_start date, p_type public.student_type,
  p_program uuid default null, p_fee int default null, p_free_reason text default null,
  p_schedule jsonb default '[1,2,3,4,5]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b_id uuid; e_id uuid; v_code text; has_program boolean;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_student is null or not exists (select 1 from public.students where id = p_student) then
    raise exception 'Student not found';
  end if;
  if p_start is null then raise exception 'Pick a start date'; end if;
  if p_schedule is null or jsonb_typeof(p_schedule) <> 'array' or jsonb_array_length(p_schedule) = 0
     or exists (select 1 from jsonb_array_elements(p_schedule) d
                 where not coalesce(case when jsonb_typeof(d) = 'number'
                                         then (d::text)::numeric in (1, 2, 3, 4, 5, 6, 7) end, false)) then
    raise exception 'Pick at least one class day';
  end if;

  b_id := public.create_batch(p_course_plan, p_start, 5, null, p_schedule, 'individual');

  select exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'assign_student' and 'p_program' = any (p.proargnames)) into has_program;
  if has_program then
    execute 'select public.assign_student(p_student => $1, p_batch => $2, p_type => $3, p_fee => $4,
                                          p_free_reason => $5, p_program => $6)'
       into e_id using p_student, b_id, p_type, p_fee, p_free_reason, p_program;
  else
    execute 'select public.assign_student(p_student => $1, p_batch => $2, p_type => $3, p_fee => $4,
                                          p_free_reason => $5)'
       into e_id using p_student, b_id, p_type, p_fee, p_free_reason;
  end if;

  select code into v_code from public.batches where id = b_id;
  return jsonb_build_object('batch_id', b_id, 'batch_code', v_code, 'enrollment_id', e_id);
end $$;

-- ---------- Working report (docs/22 §11.3) ----------
create or replace function public.get_work_report(
  p_enrollment uuid, p_fill_from_plan boolean default false, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_admin boolean := public.is_admin();
  v_fill boolean := coalesce(p_fill_from_plan, false);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_today date := public.today_ist();
  v_last date;
  r record;
  st record;
  v_min int;
  v_program text;
  v_by text;
  v_rows jsonb;
  v_feedback jsonb;
  v_eod int;
  v_plan int;
  v_total int;
  v_hours numeric;
  v_summary text;
begin
  if p_enrollment is null then raise exception 'Pick an enrolment'; end if;
  if not v_admin then
    if public.my_student_id() is null or not public.is_my_enrollment(p_enrollment) then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if v_fill then
      raise exception 'Only the Quellflow team can fill days from the plan' using errcode = '42501';
    end if;
  elsif v_fill then
    if v_reason is null then raise exception 'Give a reason to fill days from the plan'; end if;
    if char_length(v_reason) > 300 then raise exception 'Keep the reason under 300 characters'; end if;
  end if;

  select e.id, e.student_id, e.batch_id, e.status, e.start_date, e.end_date, to_jsonb(e) as j,
         s.code as student_code, s.full_name, s.name_on_documents, s.college,
         b.code as batch_code, b.kind as batch_kind, b.schedule_days,
         c.code as course_code, c.name as course_name, cp.duration_days
    into r
    from public.enrollments e
    join public.students s on s.id = e.student_id
    join public.batches b on b.id = e.batch_id
    join public.course_plans cp on cp.id = b.course_plan_id
    join public.courses c on c.id = cp.course_id
   where e.id = p_enrollment;
  if not found then raise exception 'Enrolment not found'; end if;

  select * into st from public.v_enrollment_stats where enrollment_id = p_enrollment;
  select coalesce(min_eod_pct, 70) into v_min from public.org_settings where id = 1;
  v_min := coalesce(v_min, 70);

  if not v_admin and (st.eod_pct is null or st.eod_pct < v_min) then
    raise exception '%', 'Your working report opens when at least ' || v_min || '% of your class days have a daily report. You are at '
                         || coalesce(st.eod_pct, 0) || '%.';
  end if;

  -- Program name, only when Programs exist (docs/22 §11.1). Never the price.
  if to_regclass('public.programs') is not null and r.j ->> 'program_id' is not null then
    begin
      execute 'select name from public.programs where id = $1' into v_program using (r.j ->> 'program_id')::uuid;
    exception when undefined_column or undefined_table then
      v_program := null;
    end;
  end if;

  v_last := least(r.end_date, v_today);

  with eod as (
    select dr.report_date as d, dr.summary, dr.hours, dr.links, dr.feedback,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'title', coalesce(pi.title, te.title, pt.title),
                      'kind', case when ri.plan_item_id is not null then 'plan'
                                   when ri.track_entry_id is not null then 'daily' else 'project' end,
                      'progress', ri.progress)
                    order by ri.created_at, ri.id)
               from public.daily_report_items ri
               left join public.batch_plan_items pi on pi.id = ri.plan_item_id
               left join public.track_entries te on te.id = ri.track_entry_id
               left join public.project_tasks pt on pt.id = ri.project_task_id
              where ri.report_id = dr.id), '[]'::jsonb) as items
      from public.daily_reports dr
     where dr.enrollment_id = r.id
  ),
  missing as (
    select g.d::date as d
      from generate_series(r.start_date, v_last, interval '1 day') g(d)
     where v_fill and g.d::date < v_today
       and public.is_working_day(g.d::date, r.schedule_days)
       and not exists (select 1 from eod where eod.d = g.d::date)
  ),
  planned as (
    select m.d,
           jsonb_agg(jsonb_build_object('title', i.title, 'kind', 'plan', 'progress', null) order by i.seq) as items
      from missing m
      join public.batch_plans bp on bp.batch_id = r.batch_id
      join public.batch_plan_items i on i.batch_plan_id = bp.id and i.planned_date = m.d
                                    and i.deleted_at is null and i.skipped_at is null
     group by m.d
  ),
  all_rows as (
    select d, 'eod' as source, summary, items, hours, links, feedback from eod
    union all
    select d, 'plan', null, items, null::numeric, '[]'::jsonb, null from planned
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', d, 'source', source, 'summary', summary, 'items', items,
           'hours', hours, 'links', links, 'feedback', feedback) order by d), '[]'::jsonb),
         count(*) filter (where source = 'eod')::int,
         count(*) filter (where source = 'plan')::int,
         sum(hours) filter (where source = 'eod')
    into v_rows, v_eod, v_plan, v_hours
    from all_rows;

  -- Y in "X of Y days": class days from the start up to yesterday (or the end date), plus any other day with a report.
  select count(*)::int into v_total from (
    select g.d::date as d
      from generate_series(r.start_date, v_last, interval '1 day') g(d)
     where g.d::date < v_today and public.is_working_day(g.d::date, r.schedule_days)
    union
    select dr.report_date from public.daily_reports dr where dr.enrollment_id = r.id) z;

  select coalesce(jsonb_agg(jsonb_build_object('date', dr.report_date, 'text', dr.feedback) order by dr.report_date), '[]'::jsonb)
    into v_feedback
    from public.daily_reports dr
   where dr.enrollment_id = r.id and dr.feedback is not null and btrim(dr.feedback) <> '';

  if v_admin then
    select coalesce(nullif(btrim(p.full_name), ''), p.email) into v_by from public.profiles p where p.id = (select auth.uid());
  end if;

  if v_admin and v_fill then
    v_summary := 'Working report generated with ' || v_plan || ' day' || case when v_plan = 1 then '' else 's' end || ' from the plan';
    -- One row per admin, reason and outcome; reloading the same report within 10 minutes does not repeat it.
    if not exists (
        select 1 from public.activities a
         where a.enrollment_id = r.id and a.created_by = (select auth.uid()) and a.kind = 'system'
           and a.summary = v_summary and a.outcome = v_reason and a.occurred_at > now() - interval '10 minutes') then
      insert into public.activities (student_id, enrollment_id, kind, summary, outcome)
      values (r.student_id, r.id, 'system', v_summary, v_reason);
    end if;
  end if;

  return jsonb_build_object(
    'header', jsonb_build_object(
      'student', r.full_name, 'name_on_documents', r.name_on_documents, 'student_code', r.student_code,
      'college', r.college, 'program', v_program,
      'plan', r.course_name || ', ' || r.duration_days || ' days', 'course_code', r.course_code,
      'batch', r.batch_code, 'batch_kind', r.batch_kind,
      'start_date', r.start_date, 'end_date', r.end_date, 'status', r.status),
    'kpis', jsonb_build_object(
      'eod_due', st.eod_due, 'eod_submitted', st.eod_submitted, 'eod_pct', st.eod_pct, 'eod_streak', st.eod_streak,
      'min_eod_pct', v_min, 'avg_hours', st.avg_hours, 'total_hours', coalesce(v_hours, 0),
      'items_ahead', st.items_ahead, 'items_on_plan', st.items_on_plan, 'items_late', st.items_late,
      'items_extra', st.items_extra, 'items_behind', st.items_behind,
      'attendance_pct', st.attendance_pct, 'tasks_pct', st.tasks_pct),
    'days', v_rows,
    'feedback', v_feedback,
    'totals', jsonb_build_object('days_eod', v_eod, 'days_plan', v_plan, 'days_total', greatest(v_total, v_eod + v_plan)),
    'generated', jsonb_build_object(
      'at', now(), 'by', v_by, 'filled_from_plan', v_fill,
      'reason', case when v_admin and v_fill then v_reason end));
end $$;

-- ---------- Grants ----------
revoke all on function public.create_batch(uuid, date, int, text, jsonb, text),
  public.start_individual(uuid, uuid, date, public.student_type, uuid, int, text, jsonb),
  public.get_work_report(uuid, boolean, text),
  public.guard_individual_seats() from public, anon;
grant execute on function public.create_batch(uuid, date, int, text, jsonb, text),
  public.start_individual(uuid, uuid, date, public.student_type, uuid, int, text, jsonb),
  public.get_work_report(uuid, boolean, text) to authenticated, service_role;
