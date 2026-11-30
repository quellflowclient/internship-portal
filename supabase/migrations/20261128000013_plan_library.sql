-- =====================================================================
-- Plan library (docs/22 §10). A course plan (stack × 30/60/90 days) is THE plan and lives
-- without any batch. Batches copy its active template version and then edit their own copy.
--   course_plans:     batch_use ('batches' | 'reference'), summary, share_token, share_enabled
--   batch_plans:      source_template_id (the library version copied by create_batch)
--   batch_plan_items: source_item_id (the library item it was copied from; null = added in the batch)
--   create_batch:     refuses reference-only plans, records the source
--   batch_plan_changes(batch):     "N changes from the library"
--   get_shared_course_plan(token): public page /p/<token> (no fee, no ids, no dates)
--   add_tech_stack(code, name, use): a new course with its 30/60/90 course plans
-- =====================================================================

-- ---------- Course plans ----------
alter table public.course_plans
  add column if not exists batch_use text not null default 'batches'
    constraint course_plans_batch_use_check check (batch_use in ('batches', 'reference')),
  add column if not exists summary text
    constraint course_plans_summary_len check (summary is null or char_length(summary) <= 600),
  add column if not exists share_token text unique default replace(gen_random_uuid()::text, '-', ''),
  add column if not exists share_enabled boolean not null default true;
-- A volatile default already fills existing rows one by one; this covers anything left over.
update public.course_plans set share_token = replace(gen_random_uuid()::text, '-', '') where share_token is null;
alter table public.course_plans alter column share_token set not null;

-- ---------- Where a batch plan came from ----------
alter table public.batch_plans
  add column if not exists source_template_id uuid references public.plan_templates (id) on delete set null;
alter table public.batch_plan_items
  add column if not exists source_item_id uuid references public.plan_template_items (id) on delete set null;
create index if not exists batch_plan_items_source_idx on public.batch_plan_items (source_item_id) where source_item_id is not null;

-- Backfill: existing batches were copied from their plan's active template (same seq, inserted
-- in the same transaction as the batch, so created_at matches). Not a content edit: keep the
-- draft clean and updated_at unchanged.
update public.batch_plans bp
   set source_template_id = t.id
  from public.batches b
  join public.plan_templates t on t.course_plan_id = b.course_plan_id and t.active
 where b.id = bp.batch_id and bp.source_template_id is null;

alter table public.batch_plan_items disable trigger batch_plan_items_dirty;
alter table public.batch_plan_items disable trigger batch_plan_items_updated;
update public.batch_plan_items i
   set source_item_id = ti.id
  from public.batch_plans bp
  join public.batches b on b.id = bp.batch_id
  join public.plan_template_items ti on ti.template_id = bp.source_template_id
 where i.batch_plan_id = bp.id and i.source_item_id is null and ti.seq = i.seq and i.created_at = b.created_at;
alter table public.batch_plan_items enable trigger batch_plan_items_dirty;
alter table public.batch_plan_items enable trigger batch_plan_items_updated;

-- ---------- create_batch: same signature (grants kept), refuses reference-only plans ----------
create or replace function public.create_batch(
  p_course_plan uuid, p_start date, p_capacity int default 20,
  p_session_time text default null, p_schedule jsonb default '[1,2,3,4,5]'::jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare cp record; v_code text; b_id uuid; bp_id uuid; t_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select p.id, p.duration_days, p.batch_use, c.code as course_code into cp
    from public.course_plans p join public.courses c on c.id = p.course_id
   where p.id = p_course_plan and p.active;
  if not found then raise exception 'Course plan not found or inactive'; end if;
  if cp.batch_use <> 'batches' then
    raise exception 'This plan is reference only. Set it to "Runs batches" in Plans first.';
  end if;
  v_code := public.next_code('batch', jsonb_build_object('TRACK', cp.course_code, 'DUR', cp.duration_days::text,
                                                         'YYMM', to_char(p_start, 'YYMM')));
  insert into public.batches (code, course_plan_id, start_date, end_date, schedule_days, session_time, capacity)
  values (v_code, p_course_plan, p_start, p_start + cp.duration_days - 1, p_schedule, p_session_time, p_capacity)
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

-- ---------- "N changes from the library" ----------
-- Counts batch items whose title, kind or date (from the day number) differ from the library
-- item they were copied from, plus items added in the batch and library items removed from it
-- (soft-deleted in the batch). Skips are tracking, not changes. Null = not copied from the library.
-- Runs as the caller (RLS): admins see the real count.
create or replace function public.batch_plan_changes(p_batch uuid) returns int
language sql stable set search_path = public as $$
  with bp as (
    select bp.id, bp.source_template_id, b.start_date, b.schedule_days
      from public.batch_plans bp join public.batches b on b.id = bp.batch_id
     where bp.batch_id = p_batch and bp.source_template_id is not null),
  bi as (
    select i.id, i.source_item_id, i.title, i.kind, i.planned_date
      from public.batch_plan_items i join bp on bp.id = i.batch_plan_id
     where i.deleted_at is null),
  ti as (
    select t.id, t.title, t.kind, public.nth_working_day(bp.start_date, t.day_offset, bp.schedule_days) as planned_date
      from public.plan_template_items t join bp on t.template_id = bp.source_template_id)
  select case when exists (select 1 from bp) then (
    select count(*)::int
      from bi full join ti on ti.id = bi.source_item_id
     where bi.id is null or ti.id is null
        or bi.title is distinct from ti.title or bi.kind <> ti.kind or bi.planned_date <> ti.planned_date)
  end
$$;

-- ---------- Public library plan (anon): no fee, no ids, no dates ----------
create or replace function public.get_shared_course_plan(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record; t record; items jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return null; end if;
  select p.id, p.duration_days, p.summary, c.code, c.name into r
    from public.course_plans p join public.courses c on c.id = p.course_id
   where p.share_token = p_token and p.share_enabled and p.active and c.active;
  if not found then return null; end if;
  select pt.id, pt.version into t from public.plan_templates pt where pt.course_plan_id = r.id and pt.active;
  if t.id is not null then
    select jsonb_agg(jsonb_build_object(
             'week', i.week, 'day', i.day_offset, 'kind', i.kind, 'title', i.title,
             'description', i.description, 'resources', i.resources, 'duration_min', i.duration_min)
           order by i.day_offset, i.seq)
      into items
      from public.plan_template_items i where i.template_id = t.id;
  end if;
  return jsonb_build_object(
    'course', r.name, 'code', r.code, 'duration_days', r.duration_days, 'summary', r.summary,
    'version', t.version, 'items', coalesce(items, '[]'::jsonb));
end $$;

-- ---------- Add a tech stack with its 30/60/90 plans ----------
-- Fees start at 0 (set them in Settings → Course plans). Items are added in Plans.
create or replace function public.add_tech_stack(p_code text, p_name text, p_use text default 'reference')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_code text := upper(btrim(coalesce(p_code, ''))); v_name text := btrim(coalesce(p_name, '')); c_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_code !~ '^[A-Z]{2}$' then raise exception 'The code must be 2 letters, for example AA'; end if;
  if v_name = '' or char_length(v_name) > 80 then raise exception 'Enter a name of up to 80 characters'; end if;
  if p_use is null or p_use not in ('batches', 'reference') then raise exception 'Pick how the plans are used'; end if;
  if exists (select 1 from public.courses where code = v_code) then
    raise exception 'The code % is already used', v_code using errcode = '23505';
  end if;
  insert into public.courses (code, name) values (v_code, v_name) returning id into c_id;
  insert into public.course_plans (course_id, duration_days, fee_inr, batch_use)
  select c_id, d, 0, p_use from unnest(array[30, 60, 90]) as d;
  return c_id;
end $$;

-- ---------- Grants ----------
revoke all on function public.batch_plan_changes(uuid), public.get_shared_course_plan(text),
  public.add_tech_stack(text, text, text) from public, anon, authenticated;
grant execute on function public.batch_plan_changes(uuid), public.add_tech_stack(text, text, text) to authenticated, service_role;
grant execute on function public.get_shared_course_plan(text) to anon, authenticated, service_role;
