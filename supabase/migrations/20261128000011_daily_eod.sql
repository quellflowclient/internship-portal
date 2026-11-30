-- =====================================================================
-- v2.5 · Daily instructions, EOD reports and KPIs (docs/22 §1–§4, §9 D1, D2, D4, D5).
--   track_entries become "Daily": instructions + published_at (null = draft, hidden from students).
--   daily_reports / daily_report_items: the student's end-of-day report.
--     Student: own ACTIVE enrolment, report_date <= today (IST), editable until 12:00 IST the next day.
--     Admin: reads all, may set only reviewed_at / reviewed_by / feedback.
--   v_plan_item_alignment: ahead / on plan / late / behind / extra per enrolment (computed, never typed).
--   v_enrollment_stats gains the EOD and alignment KPIs (columns appended; dependants untouched)
--   and `eligible` also needs eod_pct >= org_settings.min_eod_pct.
--   get_my_today(enrollment): the student's Home → Today data.
-- =====================================================================

-- ---------- Settings ----------
alter table public.org_settings
  add column min_eod_pct int not null default 70 check (min_eod_pct between 0 and 100);

-- ---------- Daily instructions on track entries ----------
alter table public.track_entries
  add column instructions text check (instructions is null or length(instructions) <= 5000),
  add column published_at timestamptz;

-- Entries logged before this change were shown to students: keep them visible.
update public.track_entries set published_at = created_at where published_at is null;

create index track_entries_published_idx on public.track_entries (batch_id, held_on) where published_at is not null and deleted_at is null;

-- Students see only published, non-deleted entries of their own batch.
drop policy "track_entries: student read own batch" on public.track_entries;
create policy "track_entries: student read own published" on public.track_entries for select to authenticated
  using (deleted_at is null and published_at is not null and public.is_my_batch(batch_id));

-- ---------- EOD reports ----------
create table public.daily_reports (
  id             uuid primary key default gen_random_uuid(),
  enrollment_id  uuid not null references public.enrollments (id) on delete cascade,
  report_date    date not null,
  summary        text not null check (char_length(btrim(summary)) between 20 and 2000),
  hours          numeric(3, 1) check (hours is null or (hours between 0 and 16 and hours * 2 = trunc(hours * 2))),
  blockers       text check (blockers is null or length(blockers) <= 1000),
  links          jsonb not null default '[]'::jsonb check (jsonb_typeof(links) = 'array' and jsonb_array_length(links) <= 10),
  submitted_at   timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  reviewed_at    timestamptz,
  reviewed_by    uuid references public.profiles (id),
  feedback       text check (feedback is null or length(feedback) <= 2000),
  unique (enrollment_id, report_date)
);
create index daily_reports_date_idx on public.daily_reports (report_date);

create table public.daily_report_items (
  id               uuid primary key default gen_random_uuid(),
  report_id        uuid not null references public.daily_reports (id) on delete cascade,
  plan_item_id     uuid references public.batch_plan_items (id) on delete cascade,
  track_entry_id   uuid references public.track_entries (id) on delete cascade,
  project_task_id  uuid references public.project_tasks (id) on delete cascade,
  progress         text not null default 'done' check (progress in ('done', 'partial')),
  created_at       timestamptz not null default now(),
  constraint daily_report_items_one_ref check (num_nonnulls(plan_item_id, track_entry_id, project_task_id) = 1)
);
create index daily_report_items_report_idx on public.daily_report_items (report_id);
create unique index daily_report_items_plan_uq  on public.daily_report_items (report_id, plan_item_id) where plan_item_id is not null;
create unique index daily_report_items_entry_uq on public.daily_report_items (report_id, track_entry_id) where track_entry_id is not null;
create unique index daily_report_items_task_uq  on public.daily_report_items (report_id, project_task_id) where project_task_id is not null;
create index daily_report_items_plan_idx  on public.daily_report_items (plan_item_id) where plan_item_id is not null;
create index daily_report_items_entry_idx on public.daily_report_items (track_entry_id) where track_entry_id is not null;

-- 12:00 IST (org time zone) on the day after the report date.
create or replace function public.eod_deadline(p_date date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select ((p_date + 1) + time '12:00') at time zone coalesce((select timezone from public.org_settings where id = 1), 'Asia/Kolkata')
$$;

-- ---------- Guard: who may write what (D1, D5) ----------
-- Calls without a signed-in user (service role, maintenance, migrations) pass unchanged.
create or replace function public.guard_daily_reports() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  review text[] := array['reviewed_at', 'reviewed_by', 'feedback', 'updated_at'];
  content text[] := array['summary', 'hours', 'blockers', 'links', 'updated_at'];
  st public.enrollment_status;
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
  select status into st from public.enrollments where id = new.enrollment_id;
  if st is distinct from 'active' then
    raise exception 'Reports can be sent only while your enrolment is active';
  end if;
  if new.report_date > public.today_ist() then
    raise exception 'A report cannot be for a future date';
  end if;
  if now() >= public.eod_deadline(new.report_date) then
    raise exception 'This report is closed. Reports can be edited until 12:00 the next day.';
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
create trigger daily_reports_guard before insert or update on public.daily_reports
  for each row execute function public.guard_daily_reports();

create or replace function public.guard_daily_report_items() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  r record;
begin
  select dr.id, dr.report_date, e.id as enrollment_id, e.batch_id, e.student_id, e.status
    into r
    from public.daily_reports dr join public.enrollments e on e.id = dr.enrollment_id
   where dr.id = case when tg_op = 'DELETE' then old.report_id else new.report_id end;

  if uid is not null then
    if public.is_admin() then raise exception 'Only the student changes report items' using errcode = '42501'; end if;
    if not public.is_my_enrollment(r.enrollment_id) then raise exception 'not allowed' using errcode = '42501'; end if;
    if r.status is distinct from 'active' then raise exception 'Reports can be sent only while your enrolment is active'; end if;
    if now() >= public.eod_deadline(r.report_date) then
      raise exception 'This report is closed. Reports can be edited until 12:00 the next day.';
    end if;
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
create trigger daily_report_items_guard before insert or update or delete on public.daily_report_items
  for each row execute function public.guard_daily_report_items();

create trigger daily_reports_updated before update on public.daily_reports
  for each row execute function public.set_updated_at();
create trigger audit_daily_reports after insert or update or delete on public.daily_reports
  for each row execute function public.audit_row();

-- ---------- RLS ----------
alter table public.daily_reports enable row level security;
alter table public.daily_report_items enable row level security;

create policy "daily_reports: admin read" on public.daily_reports for select to authenticated using (public.is_admin());
create policy "daily_reports: admin review" on public.daily_reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());              -- columns limited by guard_daily_reports()
create policy "daily_reports: student read own" on public.daily_reports for select to authenticated
  using (public.is_my_enrollment(enrollment_id));
create policy "daily_reports: student insert own" on public.daily_reports for insert to authenticated
  with check (public.is_my_enrollment(enrollment_id));                   -- active, date and deadline in the guard
create policy "daily_reports: student update own" on public.daily_reports for update to authenticated
  using (public.is_my_enrollment(enrollment_id)) with check (public.is_my_enrollment(enrollment_id));

create policy "daily_report_items: admin read" on public.daily_report_items for select to authenticated using (public.is_admin());
create policy "daily_report_items: student read own" on public.daily_report_items for select to authenticated
  using (exists (select 1 from public.daily_reports r where r.id = report_id and public.is_my_enrollment(r.enrollment_id)));
create policy "daily_report_items: student write own" on public.daily_report_items for insert to authenticated
  with check (exists (select 1 from public.daily_reports r where r.id = report_id and public.is_my_enrollment(r.enrollment_id)));
create policy "daily_report_items: student update own" on public.daily_report_items for update to authenticated
  using (exists (select 1 from public.daily_reports r where r.id = report_id and public.is_my_enrollment(r.enrollment_id)))
  with check (exists (select 1 from public.daily_reports r where r.id = report_id and public.is_my_enrollment(r.enrollment_id)));
create policy "daily_report_items: student delete own" on public.daily_report_items for delete to authenticated
  using (exists (select 1 from public.daily_reports r where r.id = report_id and public.is_my_enrollment(r.enrollment_id)));

revoke all on public.daily_reports, public.daily_report_items from anon, authenticated;
grant select, insert, update on public.daily_reports to authenticated;
grant select, insert, update, delete on public.daily_report_items to authenticated;
grant all on public.daily_reports, public.daily_report_items to service_role;

-- ---------- Alignment (docs/22 §1) ----------
-- One row per (enrolment, plan item) and per extra (published entry with no plan item, or a project task ticked done).
-- First evidence = the earlier of: a published entry for the item (held_on), or this student's EOD "done" tick
-- (directly, or on a published entry linked to the item). Runs as the view owner and filters rows itself.
create view public.v_plan_item_alignment as
select e.id as enrollment_id, e.student_id, e.batch_id,
       i.id as plan_item_id, null::uuid as track_entry_id, null::uuid as project_task_id,
       i.kind, i.title, i.planned_date, ev.first_on as first_evidence_on,
       case
         when i.skipped_at is not null then 'skipped'
         when ev.first_on is null and i.planned_date < public.today_ist() then 'behind'
         when ev.first_on is null then 'planned'
         when ev.first_on < i.planned_date then 'ahead'
         when ev.first_on = i.planned_date then 'on_plan'
         else 'late'
       end as label
  from public.enrollments e
  join public.batch_plans bp on bp.batch_id = e.batch_id
  join public.batch_plan_items i on i.batch_plan_id = bp.id and i.deleted_at is null and i.planned_date >= e.start_date
  cross join lateral (
    select least(
      (select min(t.held_on) from public.track_entries t
        where t.plan_item_id = i.id and t.deleted_at is null and t.published_at is not null),
      (select min(r.report_date) from public.daily_report_items ri
         join public.daily_reports r on r.id = ri.report_id
         left join public.track_entries t on t.id = ri.track_entry_id
        where r.enrollment_id = e.id and ri.progress = 'done'
          and (ri.plan_item_id = i.id or t.plan_item_id = i.id))) as first_on) ev
 where e.status in ('assigned', 'active', 'completed', 'not_completed')
   and (public.is_admin() or e.student_id = public.my_student_id())
union all
select e.id, e.student_id, e.batch_id, null, t.id, null, t.kind, t.title, null, t.held_on, 'extra'
  from public.enrollments e
  join public.track_entries t on t.batch_id = e.batch_id and t.plan_item_id is null
   and t.deleted_at is null and t.published_at is not null and t.held_on between e.start_date and e.end_date
 where e.status in ('assigned', 'active', 'completed', 'not_completed')
   and (public.is_admin() or e.student_id = public.my_student_id())
union all
select e.id, e.student_id, e.batch_id, null, null, pt.id, 'task'::public.plan_kind, pt.title, null, x.first_on, 'extra'
  from public.enrollments e
  join lateral (
    select ri.project_task_id, min(r.report_date) as first_on
      from public.daily_report_items ri join public.daily_reports r on r.id = ri.report_id
     where r.enrollment_id = e.id and ri.project_task_id is not null and ri.progress = 'done'
     group by ri.project_task_id) x on true
  join public.project_tasks pt on pt.id = x.project_task_id
 where e.status in ('assigned', 'active', 'completed', 'not_completed')
   and (public.is_admin() or e.student_id = public.my_student_id());

revoke all on public.v_plan_item_alignment from anon, authenticated;
grant select on public.v_plan_item_alignment to authenticated;

-- ---------- KPIs (docs/22 §4): columns appended, so v_student_list and v_my_enrollments stay as they are ----------
-- eod_due: class days (batch schedule, holidays off) from the enrolment start up to the end date; today counts
-- only once its report is in (the day is not over yet). eod_streak: consecutive due days with a report, newest first.
create or replace view public.v_enrollment_stats as
select e.id as enrollment_id, e.student_id, e.batch_id,
       att.marked, att.present,
       case when att.marked > 0 then round(100.0 * att.present / att.marked)::int end as attendance_pct,
       wk.given, wk.done,
       case when wk.given > 0 then round(100.0 * wk.done / wk.given)::int end as tasks_pct,
       wk.quiz_avg,
       (coalesce(case when att.marked > 0 then 100.0 * att.present / att.marked end, 0)
          >= (select min_attendance_pct from public.org_settings where id = 1)
        and coalesce(case when wk.given > 0 then 100.0 * wk.done / wk.given end, 100)
          >= (select min_task_pct from public.org_settings where id = 1)
        and coalesce(case when eod.due > 0 then 100.0 * eod.submitted / eod.due end, 100)
          >= (select min_eod_pct from public.org_settings where id = 1)) as eligible,
       eod.due as eod_due,
       eod.submitted as eod_submitted,
       case when eod.due > 0 then round(100.0 * eod.submitted / eod.due)::int end as eod_pct,
       eod.streak as eod_streak,
       al.ahead as items_ahead,
       al.on_plan as items_on_plan,
       al.late as items_late,
       al.extra as items_extra,
       al.behind as items_behind,
       (select round(avg(r.hours), 1) from public.daily_reports r where r.enrollment_id = e.id and r.hours is not null) as avg_hours
  from public.enrollments e
  join public.batches b on b.id = e.batch_id
  left join lateral (
    select count(*)::int as marked, count(*) filter (where a.mark = 'present')::int as present
      from public.attendance a join public.track_entries t on t.id = a.track_entry_id and t.deleted_at is null
     where a.enrollment_id = e.id) att on true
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

-- ---------- Student Home → Today ----------
-- p_day: the report day (default today; yesterday stays editable until 12:00). Never returns money or other students.
create or replace function public.get_my_today(p_enrollment uuid, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t date := public.today_ist();
  d date := coalesce(p_day, public.today_ist());
  e record;
  v_items jsonb := '[]'::jsonb;
  res jsonb;
begin
  if p_enrollment is null or not public.is_my_enrollment(p_enrollment) then return null; end if;
  select en.id, en.student_id, en.batch_id, en.status, en.start_date, en.end_date,
         bp.id as plan_id, coalesce(bp.published_version, 0) as published_version
    into e
    from public.enrollments en
    left join public.batch_plans bp on bp.batch_id = en.batch_id
   where en.id = p_enrollment and en.status in ('assigned', 'active', 'completed', 'not_completed');
  if not found then return null; end if;
  if d > t then d := t; end if;

  if e.published_version > 0 then
    select v.items into v_items from public.batch_plan_versions v where v.batch_plan_id = e.plan_id and v.version = e.published_version;
  end if;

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
    'editable', e.status = 'active' and d <= t and now() < public.eod_deadline(d),
    'deadline', public.eod_deadline(d),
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

revoke all on function public.get_my_today(uuid, date), public.eod_deadline(date),
  public.guard_daily_reports(), public.guard_daily_report_items() from public, anon;
grant execute on function public.get_my_today(uuid, date), public.eod_deadline(date) to authenticated, service_role;


-- Only published Daily entries count as "done" for students and the public plan page.
create or replace function public.get_my_plan(p_enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record; v public.batch_plan_versions; items jsonb;
begin
  if p_enrollment is null or not public.is_my_enrollment(p_enrollment) then return null; end if;
  select e.id, b.code, b.start_date, b.end_date, b.session_time, b.schedule_days,
         bp.id as plan_id, coalesce(bp.published_version, 0) as published_version,
         coalesce(bp.show_done_marks, true) as show_done_marks,
         c.name as course_name, p.duration_days
    into r
    from public.enrollments e
    join public.batches b on b.id = e.batch_id
    join public.course_plans p on p.id = b.course_plan_id
    join public.courses c on c.id = p.course_id
    left join public.batch_plans bp on bp.batch_id = b.id
   where e.id = p_enrollment
     and e.status in ('assigned', 'active', 'completed', 'not_completed');
  if not found then return null; end if;

  if r.published_version > 0 then
    select * into v from public.batch_plan_versions where batch_plan_id = r.plan_id and version = r.published_version;
    select jsonb_agg(x.it - 'id' || jsonb_build_object(
             'done', r.show_done_marks and exists (select 1 from public.track_entries t
                                                    where t.plan_item_id = (x.it ->> 'id')::uuid and t.deleted_at is null
                                                    and t.published_at is not null),
             'skipped', exists (select 1 from public.batch_plan_items i
                                 where i.id = (x.it ->> 'id')::uuid and i.skipped_at is not null),
             -- this student's own mark for the latest logged delivery of the item (null = not marked)
             'attendance', (select a.mark from public.attendance a
                              join public.track_entries t on t.id = a.track_entry_id and t.deleted_at is null
                             where t.plan_item_id = (x.it ->> 'id')::uuid and a.enrollment_id = p_enrollment
                             order by t.held_on desc, t.created_at desc limit 1))
           order by x.ord)
      into items
      from jsonb_array_elements(v.items) with ordinality as x(it, ord);
  end if;

  return jsonb_build_object(
    'batch', r.code, 'course', r.course_name, 'duration_days', r.duration_days,
    'start_date', r.start_date, 'end_date', r.end_date, 'session_time', r.session_time, 'schedule_days', r.schedule_days,
    'version', case when r.published_version > 0 then v.version end,
    'published_at', v.published_at, 'change_note', v.change_note,
    'items', coalesce(items, '[]'::jsonb));
end $$;

create or replace function public.get_shared_plan(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record; v public.batch_plan_versions; items jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return null; end if;
  select bp.id, bp.published_version, bp.show_done_marks, b.code, b.start_date, b.end_date, b.session_time, b.schedule_days,
         b.whatsapp_url, b.classroom_url, b.meet_url, b.playlist_url, c.name as course_name, p.duration_days
    into r
    from public.batch_plans bp
    join public.batches b on b.id = bp.batch_id
    join public.course_plans p on p.id = b.course_plan_id
    join public.courses c on c.id = p.course_id
   where bp.share_token = p_token and bp.share_enabled and bp.published_version > 0;
  if not found then return null; end if;
  select * into v from public.batch_plan_versions where batch_plan_id = r.id and version = r.published_version;
  select jsonb_agg(x.it - 'id' || jsonb_build_object(
           'done', r.show_done_marks and exists (select 1 from public.track_entries t
                                                  where t.plan_item_id = (x.it ->> 'id')::uuid and t.deleted_at is null
                                                    and t.published_at is not null),
           'skipped', exists (select 1 from public.batch_plan_items i
                               where i.id = (x.it ->> 'id')::uuid and i.skipped_at is not null))
         order by x.ord)
    into items
    from jsonb_array_elements(v.items) with ordinality as x(it, ord);
  return jsonb_build_object(
    'batch', r.code, 'course', r.course_name, 'duration_days', r.duration_days,
    'start_date', r.start_date, 'end_date', r.end_date, 'session_time', r.session_time, 'schedule_days', r.schedule_days,
    'version', v.version, 'published_at', v.published_at, 'change_note', v.change_note,
    'links', jsonb_build_object('whatsapp', r.whatsapp_url, 'classroom', r.classroom_url, 'meet', r.meet_url, 'playlist', r.playlist_url),
    'items', coalesce(items, '[]'::jsonb));
end $$;
