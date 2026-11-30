-- =====================================================================
-- Attendance punch, always-editable timesheet and per-batch rules (docs/22 §12.1, §12.2).
--   batches: attendance_mode (punch | session | off), punch window (IST), timesheet_open_until,
--            min_attendance_pct / min_eod_pct overrides (null = org_settings).
--            Batches that exist before this migration keep the session flow (attendance_mode = 'session').
--   attendance_punches: one row per enrolment and class day.
--     Student: insert only, own ACTIVE enrolment, batch in punch mode, today (IST), a class day inside the
--              batch and enrolment dates, inside the punch window. No update or delete.
--     Admin:   insert / update / delete with a reason (late punch, correction), audited with the reason.
--              correct_punch() is the one admin entry point used by the app.
--   daily_reports (Timesheet): no 12:00 rule any more. The student edits any day up to today while the
--     enrolment is active or completed, unless batches.timesheet_open_until is set and has passed.
--   v_enrollment_stats: marked / present / attendance_pct follow the batch attendance_mode
--     (punch = punched class days of the class days due, session = marked sessions, off = null);
--     eligibility uses the batch overrides. Columns appended: attendance_mode, att_min_pct, eod_min_pct.
--   get_my_today: adds `punch` (mode, can_punch, window, punched_at, class_day, note) and timesheet_open_until.
-- =====================================================================

-- ---------- Batch rules ----------
alter table public.batches
  add column attendance_mode text not null default 'punch'
    constraint batches_attendance_mode_check check (attendance_mode in ('punch', 'session', 'off')),
  add column punch_start time not null default '09:00',
  add column punch_end time not null default '11:00',
  add column timesheet_open_until date,
  add column min_attendance_pct int constraint batches_min_attendance_pct_check check (min_attendance_pct is null or min_attendance_pct between 0 and 100),
  add column min_eod_pct int constraint batches_min_eod_pct_check check (min_eod_pct is null or min_eod_pct between 0 and 100),
  add constraint batches_punch_window_check check (punch_start < punch_end);

-- Existing batches keep their meaning: attendance was marked per live session.
update public.batches set attendance_mode = 'session';

-- ---------- Time helpers ----------
create or replace function public.now_ist_time() returns time
language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select timezone from public.org_settings where id = 1), 'Asia/Kolkata'))::time
$$;

-- Why the student cannot punch now (null = allowed). Does not check who is asking.
create or replace function public.punch_block_reason(p_enrollment uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  t date := public.today_ist();
  now_t time := public.now_ist_time();
  r record;
begin
  select e.status, e.start_date, e.end_date, b.attendance_mode, b.punch_start, b.punch_end, b.schedule_days
    into r
    from public.enrollments e join public.batches b on b.id = e.batch_id
   where e.id = p_enrollment;
  if not found then return 'not allowed'; end if;
  if r.status is distinct from 'active' then return 'Attendance can be punched only while your enrolment is active'; end if;
  if r.attendance_mode <> 'punch' then return 'This batch does not use the attendance punch'; end if;
  if t < r.start_date or t > r.end_date then return 'Today is outside your batch dates'; end if;
  if not public.is_working_day(t, r.schedule_days) then return 'Today is not a class day'; end if;
  if now_t < r.punch_start or now_t >= r.punch_end then
    return format('Attendance opens %s–%s IST on class days', to_char(r.punch_start, 'HH24:MI'), to_char(r.punch_end, 'HH24:MI'));
  end if;
  if exists (select 1 from public.attendance_punches p where p.enrollment_id = p_enrollment and p.day = t) then
    return 'You already punched today';
  end if;
  return null;
end $$;

-- ---------- Attendance punches ----------
create table public.attendance_punches (
  id             uuid primary key default gen_random_uuid(),
  enrollment_id  uuid not null references public.enrollments (id) on delete cascade,
  day            date not null default public.today_ist(),
  punched_at     timestamptz not null default now(),
  source         text not null default 'student' check (source in ('student', 'admin')),
  reason         text check (reason is null or char_length(btrim(reason)) between 3 and 500),
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (enrollment_id, day),
  constraint attendance_punches_admin_reason check (source = 'student' or reason is not null)
);
create index attendance_punches_day_idx on public.attendance_punches (day);

-- The function body is checked at call time, so punch_block_reason() above can read the table.
create or replace function public.guard_attendance_punches() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  why text;
  e record;
begin
  if uid is null then return coalesce(new, old); end if;   -- service role, maintenance, migrations

  if public.is_admin() then
    if tg_op = 'DELETE' then
      if coalesce(btrim(current_setting('app.punch_reason', true)), '') = '' then
        raise exception 'A reason is needed to remove a punch';
      end if;
      return old;
    end if;
    if char_length(btrim(coalesce(new.reason, ''))) < 3 then
      raise exception 'A reason is needed to add or correct a punch (for example: late punch, network issue)';
    end if;
    if tg_op = 'UPDATE' and (new.enrollment_id, new.day) is distinct from (old.enrollment_id, old.day) then
      raise exception 'A punch cannot move to another student or day';
    end if;
    select en.start_date, en.end_date into e from public.enrollments en where en.id = new.enrollment_id;
    if new.day > public.today_ist() then raise exception 'A punch cannot be for a future date'; end if;
    if new.day < e.start_date or new.day > e.end_date then raise exception 'That day is outside the student''s batch dates'; end if;
    new.reason := btrim(new.reason);
    new.source := 'admin';
    if tg_op = 'INSERT' then
      new.created_by := uid;
      new.created_at := now();
    else
      new.created_by := old.created_by;
      new.created_at := old.created_at;
    end if;
    new.updated_at := now();
    return new;
  end if;

  -- Student: insert only, for their own enrolment, today, inside the window.
  if tg_op <> 'INSERT' then
    raise exception 'Attendance cannot be changed after punching. Ask your trainer.' using errcode = '42501';
  end if;
  if public.my_student_id() is null or not public.is_my_enrollment(new.enrollment_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if new.day is distinct from public.today_ist() then
    raise exception 'You can punch only for today';
  end if;
  why := public.punch_block_reason(new.enrollment_id);
  if why is not null then raise exception '%', why; end if;
  new.punched_at := now();
  new.source := 'student';
  new.reason := null;
  new.created_by := uid;
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;
create trigger attendance_punches_guard before insert or update or delete on public.attendance_punches
  for each row execute function public.guard_attendance_punches();

-- Audit with the reason (a delete keeps the reason given for it).
create or replace function public.audit_attendance_punches() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after)
  values ((select auth.uid()), lower(tg_op), 'attendance_punches', coalesce(new.id, old.id)::text,
          case when tg_op = 'INSERT' then null else to_jsonb(old) end,
          case when tg_op = 'DELETE'
               then jsonb_build_object('reason', nullif(btrim(current_setting('app.punch_reason', true)), ''))
               else to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger audit_attendance_punches after insert or update or delete on public.attendance_punches
  for each row execute function public.audit_attendance_punches();

alter table public.attendance_punches enable row level security;
create policy "attendance_punches: admin read" on public.attendance_punches for select to authenticated using (public.is_admin());
create policy "attendance_punches: admin insert" on public.attendance_punches for insert to authenticated with check (public.is_admin());
create policy "attendance_punches: admin update" on public.attendance_punches for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "attendance_punches: admin delete" on public.attendance_punches for delete to authenticated using (public.is_admin());
create policy "attendance_punches: student read own" on public.attendance_punches for select to authenticated
  using (public.is_my_enrollment(enrollment_id));
create policy "attendance_punches: student insert own" on public.attendance_punches for insert to authenticated
  with check (public.is_my_enrollment(enrollment_id));                 -- window, mode, class day in the guard
-- No student update or delete policy: a punch is final for the student.

revoke all on public.attendance_punches from anon, authenticated;
grant select, insert, update, delete on public.attendance_punches to authenticated;
grant all on public.attendance_punches to service_role;

-- Admin: add, move the time of, or remove a punch. Always with a reason (audited).
-- p_present = false removes the punch. p_time = the punch time in IST (default: now for today, else the window start).
create or replace function public.correct_punch(p_enrollment uuid, p_day date, p_present boolean, p_reason text, p_time time default null)
returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  why text := btrim(coalesce(p_reason, ''));
  tz text := coalesce((select timezone from public.org_settings where id = 1), 'Asia/Kolkata');
  b record;
  at_ts timestamptz;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(why) < 3 then raise exception 'A reason is needed to add or correct a punch'; end if;
  select bt.punch_start into b from public.enrollments e join public.batches bt on bt.id = e.batch_id where e.id = p_enrollment;
  if not found then raise exception 'Unknown enrolment'; end if;
  if p_day is null or p_day > public.today_ist() then raise exception 'A punch cannot be for a future date'; end if;

  if not p_present then
    perform set_config('app.punch_reason', why, true);
    delete from public.attendance_punches where enrollment_id = p_enrollment and day = p_day returning id into v_id;
    perform set_config('app.punch_reason', '', true);
    return v_id;
  end if;

  at_ts := case
    when p_time is not null then (p_day + p_time) at time zone tz
    when p_day = public.today_ist() then now()
    else (p_day + b.punch_start) at time zone tz
  end;
  insert into public.attendance_punches (enrollment_id, day, punched_at, source, reason)
  values (p_enrollment, p_day, at_ts, 'admin', why)
  on conflict (enrollment_id, day) do update set punched_at = excluded.punched_at, reason = excluded.reason, source = 'admin'
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.punch_block_reason(uuid), public.guard_attendance_punches(), public.audit_attendance_punches(),
  public.correct_punch(uuid, date, boolean, text, time), public.now_ist_time() from public, anon;
grant execute on function public.correct_punch(uuid, date, boolean, text, time), public.now_ist_time() to authenticated, service_role;
grant execute on function public.punch_block_reason(uuid) to service_role;

-- ---------- Timesheet: always editable (replaces the 12:00 next-day rule) ----------
-- Whether the student may write the timesheet of this enrolment today (null = yes).
create or replace function public.timesheet_block_reason(p_enrollment uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  select e.status, b.timesheet_open_until into r
    from public.enrollments e join public.batches b on b.id = e.batch_id where e.id = p_enrollment;
  if not found then return 'not allowed'; end if;
  if r.status not in ('active', 'completed') then
    return 'The timesheet can be filled only while your enrolment is active or completed';
  end if;
  if r.timesheet_open_until is not null and public.today_ist() > r.timesheet_open_until then
    return format('The timesheet closed on %s', to_char(r.timesheet_open_until, 'DD Mon YYYY'));
  end if;
  return null;
end $$;
revoke all on function public.timesheet_block_reason(uuid) from public, anon;
grant execute on function public.timesheet_block_reason(uuid) to service_role;

create or replace function public.guard_daily_reports() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  review text[] := array['reviewed_at', 'reviewed_by', 'feedback', 'updated_at'];
  content text[] := array['summary', 'hours', 'blockers', 'links', 'updated_at'];
  why text;
begin
  if uid is null then return new; end if;

  if public.is_admin() then
    if tg_op = 'INSERT' then raise exception 'Only the student writes a report' using errcode = '42501'; end if;
    if (to_jsonb(new) - review) is distinct from (to_jsonb(old) - review) then
      raise exception 'An admin can only add feedback to a report' using errcode = '42501';
    end if;
    if new.reviewed_at is null then
      new.reviewed_by := null;
    elsif new.reviewed_at is distinct from old.reviewed_at or new.feedback is distinct from old.feedback then
      new.reviewed_at := now();
      new.reviewed_by := uid;
    end if;
    new.updated_at := old.updated_at;
    return new;
  end if;

  if public.my_student_id() is null or not public.is_my_enrollment(new.enrollment_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.enrollment_id is distinct from old.enrollment_id then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  why := public.timesheet_block_reason(new.enrollment_id);
  if why is not null then raise exception '%', why; end if;
  if new.report_date > public.today_ist() then
    raise exception 'A report cannot be for a future date';
  end if;

  if tg_op = 'INSERT' then
    new.submitted_at := now();
    new.updated_at := now();
    new.reviewed_at := null;
    new.reviewed_by := null;
    new.feedback := null;
  else
    if (to_jsonb(new) - content) is distinct from (to_jsonb(old) - content) then
      raise exception 'You can change only the summary, hours, links and blockers';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

create or replace function public.guard_daily_report_items() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  r record;
  why text;
begin
  select dr.id, dr.report_date, e.id as enrollment_id, e.batch_id, e.student_id, e.status
    into r
    from public.daily_reports dr join public.enrollments e on e.id = dr.enrollment_id
   where dr.id = case when tg_op = 'DELETE' then old.report_id else new.report_id end;

  if uid is not null then
    if public.is_admin() then raise exception 'Only the student changes report items' using errcode = '42501'; end if;
    if not public.is_my_enrollment(r.enrollment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
    why := public.timesheet_block_reason(r.enrollment_id);
    if why is not null then raise exception '%', why; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;

  if new.report_id is distinct from coalesce(old.report_id, new.report_id) then
    raise exception 'An item cannot move to another report';
  end if;
  if new.plan_item_id is not null and not exists (
      select 1 from public.batch_plan_items i join public.batch_plans p on p.id = i.batch_plan_id
       where i.id = new.plan_item_id and p.batch_id = r.batch_id and i.deleted_at is null) then
    raise exception 'That plan item is not in your batch';
  end if;
  if new.track_entry_id is not null and not exists (
      select 1 from public.track_entries t
       where t.id = new.track_entry_id and t.batch_id = r.batch_id and t.deleted_at is null and t.published_at is not null) then
    raise exception 'That daily entry is not in your batch';
  end if;
  if new.project_task_id is not null and not exists (
      select 1 from public.project_tasks t where t.id = new.project_task_id and t.assignee_student_id = r.student_id) then
    raise exception 'That project task is not assigned to you';
  end if;
  return new;
end $$;

-- ---------- KPIs: attendance follows the batch mode, minimums follow the batch overrides ----------
-- punch: class days (batch schedule, holidays off) from the enrolment start up to today or the end date;
--        today counts once punched or once the window has closed.
create or replace view public.v_enrollment_stats as
select e.id as enrollment_id, e.student_id, e.batch_id,
       case b.attendance_mode when 'punch' then pun.due when 'session' then att.marked else 0 end as marked,
       case b.attendance_mode when 'punch' then pun.punched when 'session' then att.present else 0 end as present,
       case b.attendance_mode
         when 'punch' then case when pun.due > 0 then round(100.0 * pun.punched / pun.due)::int end
         when 'session' then case when att.marked > 0 then round(100.0 * att.present / att.marked)::int end
       end as attendance_pct,
       wk.given, wk.done,
       case when wk.given > 0 then round(100.0 * wk.done / wk.given)::int end as tasks_pct,
       wk.quiz_avg,
       ((b.attendance_mode = 'off'
         or coalesce(case b.attendance_mode
                       when 'punch' then case when pun.due > 0 then 100.0 * pun.punched / pun.due end
                       else case when att.marked > 0 then 100.0 * att.present / att.marked end
                     end, 0)
            >= coalesce(b.min_attendance_pct, (select min_attendance_pct from public.org_settings where id = 1)))
        and coalesce(case when wk.given > 0 then 100.0 * wk.done / wk.given end, 100)
          >= (select min_task_pct from public.org_settings where id = 1)
        and coalesce(case when eod.due > 0 then 100.0 * eod.submitted / eod.due end, 100)
          >= coalesce(b.min_eod_pct, (select min_eod_pct from public.org_settings where id = 1))) as eligible,
       eod.due as eod_due,
       eod.submitted as eod_submitted,
       case when eod.due > 0 then round(100.0 * eod.submitted / eod.due)::int end as eod_pct,
       eod.streak as eod_streak,
       al.ahead as items_ahead,
       al.on_plan as items_on_plan,
       al.late as items_late,
       al.extra as items_extra,
       al.behind as items_behind,
       (select round(avg(r.hours), 1) from public.daily_reports r where r.enrollment_id = e.id and r.hours is not null) as avg_hours,
       b.attendance_mode,
       coalesce(b.min_attendance_pct, (select min_attendance_pct from public.org_settings where id = 1))::int as att_min_pct,
       coalesce(b.min_eod_pct, (select min_eod_pct from public.org_settings where id = 1))::int as eod_min_pct
  from public.enrollments e
  join public.batches b on b.id = e.batch_id
  left join lateral (
    select count(*)::int as marked, count(*) filter (where a.mark = 'present')::int as present
      from public.attendance a join public.track_entries t on t.id = a.track_entry_id and t.deleted_at is null
     where a.enrollment_id = e.id) att on true
  left join lateral (
    select count(*)::int as due, (count(*) filter (where x.has))::int as punched
      from (
        select g.d::date as d,
               exists (select 1 from public.attendance_punches p where p.enrollment_id = e.id and p.day = g.d::date) as has
          from generate_series(e.start_date, least(public.today_ist(), e.end_date), interval '1 day') g(d)
         where public.is_working_day(g.d::date, b.schedule_days)) x
     where x.d < public.today_ist() or x.has or public.now_ist_time() >= b.punch_end) pun on b.attendance_mode = 'punch'
  left join lateral (
    select (select count(*)::int from public.track_entries t
             where t.batch_id = e.batch_id and t.kind in ('task', 'test') and t.deleted_at is null and t.held_on >= e.start_date) as given,
           count(*) filter (where w.mark in ('done', 'late') and t.kind in ('task', 'test'))::int as done,
           round(avg(10.0 * w.score / w.max_score) filter (where t.kind = 'test' and w.score is not null and w.max_score is not null), 1) as quiz_avg
      from public.work_results w join public.track_entries t on t.id = w.track_entry_id and t.deleted_at is null
     where w.enrollment_id = e.id) wk on true
  left join lateral (
    with days as (
      select g.d::date as d,
             exists (select 1 from public.daily_reports r where r.enrollment_id = e.id and r.report_date = g.d::date) as has
        from generate_series(e.start_date, least(public.today_ist(), e.end_date), interval '1 day') g(d)
       where public.is_working_day(g.d::date, b.schedule_days)
    ), due as (
      select * from days where d < public.today_ist() or has
    )
    select count(*)::int as due,
           (count(*) filter (where has))::int as submitted,
           (count(*) filter (where d > coalesce((select max(x.d) from due x where not x.has), '-infinity'::date)))::int as streak
      from due) eod on true
  left join lateral (
    select (count(*) filter (where a.label = 'ahead'))::int as ahead,
           (count(*) filter (where a.label = 'on_plan'))::int as on_plan,
           (count(*) filter (where a.label = 'late'))::int as late,
           (count(*) filter (where a.label = 'extra'))::int as extra,
           (count(*) filter (where a.label = 'behind'))::int as behind
      from public.v_plan_item_alignment a where a.enrollment_id = e.id) al on true
 where public.is_admin() or e.student_id = public.my_student_id();

-- ---------- Student Home → Today (+ punch, timesheet always editable) ----------
-- p_day: the timesheet day (default today, never in the future). The punch is always about today.
-- Never returns money or other students.
create or replace function public.get_my_today(p_enrollment uuid, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t date := public.today_ist();
  d date := coalesce(p_day, public.today_ist());
  e record;
  v_items jsonb := '[]'::jsonb;
  v_punch jsonb;
  res jsonb;
begin
  if p_enrollment is null or not public.is_my_enrollment(p_enrollment) then return null; end if;
  select en.id, en.student_id, en.batch_id, en.status, en.start_date, en.end_date,
         bp.id as plan_id, coalesce(bp.published_version, 0) as published_version,
         b.attendance_mode, b.punch_start, b.punch_end, b.schedule_days, b.timesheet_open_until
    into e
    from public.enrollments en
    join public.batches b on b.id = en.batch_id
    left join public.batch_plans bp on bp.batch_id = en.batch_id
   where en.id = p_enrollment and en.status in ('assigned', 'active', 'completed', 'not_completed');
  if not found then return null; end if;
  if d > t then d := t; end if;

  if e.published_version > 0 then
    select v.items into v_items from public.batch_plan_versions v where v.batch_plan_id = e.plan_id and v.version = e.published_version;
  end if;

  v_punch := jsonb_build_object(
    'mode', e.attendance_mode,
    'can_punch', public.punch_block_reason(e.id) is null,
    'window', jsonb_build_object('start', to_char(e.punch_start, 'HH24:MI'), 'end', to_char(e.punch_end, 'HH24:MI')),
    'punched_at', (select p.punched_at from public.attendance_punches p where p.enrollment_id = e.id and p.day = t),
    'class_day', public.is_working_day(t, e.schedule_days) and t between e.start_date and e.end_date,
    'note', public.punch_block_reason(e.id));

  with pub as (   -- published plan items that still exist and are not skipped
    select (x.it ->> 'id')::uuid as id, (x.it ->> 'date')::date as date, x.it ->> 'kind' as kind, x.it ->> 'title' as title,
           (x.it ->> 'seq')::int as seq
      from jsonb_array_elements(coalesce(v_items, '[]'::jsonb)) x(it)
      join public.batch_plan_items i on i.id = (x.it ->> 'id')::uuid and i.deleted_at is null and i.skipped_at is null
     where (x.it ->> 'date')::date >= e.start_date
  ), ev as (       -- items with evidence: a published entry, or my own "done" tick
    select t2.plan_item_id as id from public.track_entries t2
     where t2.batch_id = e.batch_id and t2.plan_item_id is not null and t2.deleted_at is null and t2.published_at is not null
    union
    select coalesce(ri.plan_item_id, te.plan_item_id) from public.daily_report_items ri
      join public.daily_reports r on r.id = ri.report_id
      left join public.track_entries te on te.id = ri.track_entry_id
     where r.enrollment_id = e.id and ri.progress = 'done' and coalesce(ri.plan_item_id, te.plan_item_id) is not null
  ), todays as (
    select t3.* from public.track_entries t3
     where t3.batch_id = e.batch_id and t3.held_on = d and t3.deleted_at is null and t3.published_at is not null
  )
  select jsonb_build_object(
    'date', d,
    'today', t,
    'editable', d <= t and public.timesheet_block_reason(e.id) is null,
    'deadline', e.timesheet_open_until,
    'timesheet_open_until', e.timesheet_open_until,
    'punch', v_punch,
    'entries', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', x.id, 'held_on', x.held_on, 'kind', x.kind, 'title', x.title, 'instructions', x.instructions,
                 'link', x.link, 'plan_item_id', x.plan_item_id,
                 'planned_date', (select i.planned_date from public.batch_plan_items i where i.id = x.plan_item_id))
                 order by x.published_at, x.created_at) from todays x), '[]'::jsonb),
    'overdue', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'date', p.date, 'kind', p.kind, 'title', p.title)
                 order by p.date, p.seq)
                 from (select * from pub where pub.date < t and pub.id not in (select id from ev where id is not null)
                        order by pub.date desc, pub.seq desc limit 15) p), '[]'::jsonb),
    'next', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'date', p.date, 'kind', p.kind, 'title', p.title)
                 order by p.date, p.seq)
                 from (select * from pub where pub.date >= t and pub.id not in (select id from ev where id is not null)
                        and pub.id not in (select plan_item_id from todays where plan_item_id is not null)
                        order by pub.date, pub.seq limit 3) p), '[]'::jsonb),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('id', pt.id, 'title', pt.title, 'status', pt.status,
                 'due_on', pt.due_on, 'link', pt.link, 'project', pj.name, 'project_code', pj.code)
                 order by pt.due_on nulls last, pt.created_at)
                 from public.project_tasks pt join public.projects pj on pj.id = pt.project_id
                where pt.assignee_student_id = e.student_id and pt.status <> 'done'
                  and pj.archived_at is null and pj.status not in ('cancelled', 'completed')), '[]'::jsonb),
    'report', (select jsonb_build_object(
                 'id', r.id, 'report_date', r.report_date, 'summary', r.summary, 'hours', r.hours, 'blockers', r.blockers,
                 'links', r.links, 'submitted_at', r.submitted_at, 'updated_at', r.updated_at,
                 'reviewed_at', r.reviewed_at, 'feedback', r.feedback,
                 'items', coalesce((select jsonb_agg(jsonb_build_object('plan_item_id', ri.plan_item_id,
                             'track_entry_id', ri.track_entry_id, 'project_task_id', ri.project_task_id, 'progress', ri.progress))
                             from public.daily_report_items ri where ri.report_id = r.id), '[]'::jsonb))
                 from public.daily_reports r where r.enrollment_id = e.id and r.report_date = d))
    into res;
  return res;
end $$;

revoke all on function public.get_my_today(uuid, date) from public, anon;
grant execute on function public.get_my_today(uuid, date) to authenticated, service_role;
