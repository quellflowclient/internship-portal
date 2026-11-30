-- =====================================================================
-- Roadmap JSON replace/export (docs/22 §12.3) and the timesheet export (docs/22 §12.4).
--
-- Roadmap (shape: docs/21 §2 items[]: seq, week, day, kind, title, description, duration_min, resources):
--   roadmap_check_items(items):            internal; the database half of src/lib/roadmap-json.ts.
--   get_batch_roadmap(batch):              admin; the batch roadmap in that shape (day from the planned date)
--                                          plus has_history / moves per item, for the diff preview.
--   replace_library_roadmap(plan, items):  admin; replaces the items of the active library template.
--   replace_batch_roadmap(batch, items):   admin; one transaction:
--       items are matched by position (seq N = the N-th live item in roadmap order: date, seq);
--       changed items are updated, new ones inserted, planned dates recalculated from `day`
--       (nth_working_day over the batch schedule and holidays);
--       removed items with Daily entries, timesheet ticks or a published version are soft-deleted
--       (deleted_at, history kept); others are hard-deleted (draft only);
--       the plan is marked dirty, so the admin publishes a new version with a note.
--
-- Timesheet (document type `timesheet`, QF-TMS-{AY}-{TRACK}-{SEQ:4}):
--   The frozen snapshot (documents.data) holds the get_work_report() output under `report`,
--   `source` = 'log' | 'log+plan', the mentor and the signatory. Never money.
--   issue_timesheet(enrolment, fill, reason, signatory): admin. Filling class days without a daily
--       log from the roadmap needs a reason (issue_note), and get_work_report() logs it as an activity.
--   issue_my_timesheet(enrolment): student, own enrolment, own log only (get_work_report enforces
--       EOD % >= minimum). Reuses the last own-log timesheet when the log has not changed, else issues
--       a new version that supersedes it. Signed by the batch coordinator's signatory, else the first
--       active signatory (the company attests the log; the student cannot pick a signer).
--   guard_documents: the WHOLE latest version (0002 programs) + the timesheet rules.
-- =====================================================================

-- ---------- Number and template ----------
insert into public.numbering_schemes (kind, pattern) values
  ('doc:timesheet', 'QF-TMS-{AY}-{TRACK}-{SEQ:4}')
on conflict (kind) do nothing;

insert into public.document_templates (type, version, title, body, requires_acceptance) values
  ('timesheet', 1, 'Internship timesheet',
   'This timesheet records the internship work of {name} in {programme}, batch {batch}, from {start_date} to {end_date}.\n\n[Wording pending owner approval]', false)
on conflict (type, version) do nothing;

-- ---------- Issuing rules: the WHOLE guard_documents from 0002 (programs); timesheet added ----------
create or replace function public.guard_documents() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['status', 'revoked_at', 'revoked_reason', 'pdf_saved', 'shared_via', 'shared_at', 'updated_at'];
  en public.enrollment_status;
  has_note boolean;
  ts_days jsonb;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'Documents start as drafts; use issue_document()'; end if;
    return new;
  end if;
  if old.status <> 'draft' and (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'Issued documents are frozen. Issue a new version instead.';
  end if;
  if new.status <> old.status then
    if not ((old.status = 'draft' and new.status = 'issued')
         or (old.status = 'issued' and new.status = 'accepted')
         or (old.status in ('issued', 'accepted') and new.status in ('revoked', 'superseded'))
         or (old.status = 'revoked' and new.status in ('issued', 'accepted') and old.revoked_at > now() - interval '2 minutes')) then
      raise exception 'A document cannot go from % to %', old.status, new.status;
    end if;
    if new.status = 'accepted' and not exists (select 1 from public.document_acceptances a where a.document_id = new.id) then
      raise exception 'Only the student''s own acceptance can mark a document accepted';
    end if;
    if new.status = 'revoked' or old.status = 'revoked' then
      if not public.is_owner() then raise exception 'Only an owner can revoke or restore a document' using errcode = '42501'; end if;
      if new.status = 'revoked' then
        new.revoked_at := now();
      else
        new.revoked_at := null;
        new.revoked_reason := null;
      end if;
    end if;
    if old.status = 'draft' and new.status = 'issued' then
      has_note := coalesce(btrim(new.issue_note), '') <> '';
      if new.type = 'certificate' then
        select status into en from public.enrollments where id = new.enrollment_id;
        if en is distinct from 'completed' and not (public.is_owner() and has_note) then
          raise exception 'A certificate needs a completed enrolment. An owner can issue it early with a reason.';
        end if;
      elsif new.type = 'course_certificate' then
        select status into en from public.enrollments where id = new.enrollment_id and student_id = new.student_id;
        if en is distinct from 'completed' and not (public.is_owner() and has_note) then
          raise exception 'A course completion certificate needs a completed enrolment. An owner can issue it early with a reason.';
        end if;
      elsif new.type = 'experience' and not exists (
          select 1 from public.enrollments e left join public.programs p on p.id = e.program_id
           where e.id = new.enrollment_id and e.student_id = new.student_id
             and (e.type = 'stipend' or coalesce(p.entitlements ->> 'experience_letter', 'false') = 'true'))
          and not (public.is_owner() and has_note) then
        raise exception 'An experience letter needs a program with the experience letter (Mentorship) or a stipend enrolment. An owner can override with a reason.';
      elsif new.type = 'project_certificate' and not exists (
          select 1 from public.projects p join public.project_members m on m.project_id = p.id
           where p.id = new.project_id and p.kind <> 'ready_made'
             and m.student_id = new.student_id and m.role = 'builder') then
        raise exception 'A project certificate needs a builder on an internship, client or internal project';
      elsif new.type in ('participation', 'appreciation', 'custom_certificate') and not (public.is_owner() and has_note) then
        raise exception 'Certificates without an internship are issued by an owner, with a reason.';
      elsif new.type = 'timesheet' then
        if new.enrollment_id is null or not exists (
            select 1 from public.enrollments e where e.id = new.enrollment_id and e.student_id = new.student_id) then
          raise exception 'A timesheet needs an enrolment of this student';
        end if;
        ts_days := new.data #> '{report,days}';
        if (position('plan' in coalesce(new.data ->> 'source', '')) > 0
            or (jsonb_typeof(ts_days) = 'array'
                and exists (select 1 from jsonb_array_elements(ts_days) d where d ->> 'source' = 'plan')))
           and not (public.is_admin() and has_note) then
          raise exception 'A timesheet prepared from the roadmap is issued by the Quellflow team, with a reason.';
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;

-- ---------- Roadmap items: the database half of the JSON checks ----------
-- Raises a plain-words error with the item number; returns the number of items.
create or replace function public.roadmap_check_items(p_items jsonb) returns int
language plpgsql immutable set search_path = public as $$
declare
  it jsonb; i int := 0; prev_day int := 0; v_day int; res jsonb;
  int_re constant text := '^[0-9]{1,6}$';
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'The roadmap needs an items list'; end if;
  if jsonb_array_length(p_items) = 0 then raise exception 'The roadmap has no items'; end if;
  if jsonb_array_length(p_items) > 600 then raise exception 'A roadmap has at most 600 items'; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    i := i + 1;
    if jsonb_typeof(it) <> 'object' then raise exception 'Item %: not an object', i; end if;
    if jsonb_typeof(it -> 'seq') is distinct from 'number' or (it ->> 'seq') <> i::text then
      raise exception 'Item %: seq must be % (1, 2, 3 … with no gaps)', i, i;
    end if;
    if jsonb_typeof(it -> 'day') is distinct from 'number' or (it ->> 'day') !~ int_re or (it ->> 'day')::int not between 1 and 400 then
      raise exception 'Item %: day must be a whole number from 1', i;
    end if;
    v_day := (it ->> 'day')::int;
    if v_day < prev_day then raise exception 'Item %: day % comes after day %; days never go down', i, v_day, prev_day; end if;
    prev_day := v_day;
    if jsonb_typeof(it -> 'week') is distinct from 'number' or (it ->> 'week') !~ int_re or (it ->> 'week')::int not between 1 and 80 then
      raise exception 'Item %: week must be a whole number from 1', i;
    end if;
    if coalesce(it ->> 'kind', '') not in ('session', 'task', 'test', 'milestone', 'buffer') then
      raise exception 'Item %: kind must be session, task, test, milestone or buffer', i;
    end if;
    if jsonb_typeof(it -> 'title') is distinct from 'string' or btrim(it ->> 'title') = '' or char_length(it ->> 'title') > 200 then
      raise exception 'Item %: title is required (up to 200 characters)', i;
    end if;
    if coalesce(jsonb_typeof(it -> 'description'), 'null') not in ('null', 'string') or char_length(coalesce(it ->> 'description', '')) > 2000 then
      raise exception 'Item %: description must be text (up to 2000 characters) or null', i;
    end if;
    if coalesce(jsonb_typeof(it -> 'duration_min'), 'null') <> 'null'
       and (jsonb_typeof(it -> 'duration_min') <> 'number' or (it ->> 'duration_min') !~ int_re
            or (it ->> 'duration_min')::int not between 1 and 600) then
      raise exception 'Item %: duration_min must be minutes from 1 to 600, or null', i;
    end if;
    res := coalesce(it -> 'resources', '[]'::jsonb);
    if jsonb_typeof(res) = 'null' then res := '[]'::jsonb; end if;
    if jsonb_typeof(res) <> 'array' or jsonb_array_length(res) > 20 then
      raise exception 'Item %: resources must be a list (up to 20)', i;
    end if;
    if exists (select 1 from jsonb_array_elements(res) r
                where jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'url') is distinct from 'string'
                   or (r ->> 'url') !~* '^https?://\S+$' or char_length(r ->> 'url') > 500
                   or coalesce(jsonb_typeof(r -> 'label'), 'null') not in ('null', 'string')
                   or char_length(coalesce(r ->> 'label', '')) > 80) then
      raise exception 'Item %: every resource needs a label and a full https:// link', i;
    end if;
  end loop;
  return i;
end $$;

-- Calendar week of `d` in a batch starting `p_start` (Monday to Sunday, week 1 holds the start), as weekOf() in src/lib/plan.ts.
create or replace function public.batch_week_of(d date, p_start date) returns int
language sql immutable set search_path = public as $$
  select greatest(1, ((d - (extract(isodow from d)::int - 1)) - (p_start - (extract(isodow from p_start)::int - 1))) / 7 + 1)
$$;

-- ---------- Batch roadmap in the hand-off shape (admin) ----------
-- seq = position in roadmap order (planned date, seq); day = class day of the planned date;
-- week = class week (5 class days a week, docs/21 §2). Extra per item: planned_date, moves (the date
-- is not the date of its day, e.g. a weekend, so a replace moves it) and has_history.
create or replace function public.get_batch_roadmap(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record; v_items jsonb;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select bp.id as plan_id, b.start_date, b.schedule_days, c.code, cp.duration_days into r
    from public.batch_plans bp
    join public.batches b on b.id = bp.batch_id
    join public.course_plans cp on cp.id = b.course_plan_id
    join public.courses c on c.id = cp.course_id
   where bp.batch_id = p_batch;
  if not found then raise exception 'This batch has no roadmap'; end if;

  with cur as (
    select i.*, row_number() over (order by i.planned_date, i.seq, i.id)::int as pos,
           greatest(1, coalesce(public.working_days_between(r.start_date - 1, i.planned_date, r.schedule_days), 1)) as day
      from public.batch_plan_items i
     where i.batch_plan_id = r.plan_id and i.deleted_at is null)
  select coalesce(jsonb_agg(jsonb_build_object(
           'seq', cur.pos, 'week', (cur.day - 1) / 5 + 1, 'day', cur.day, 'kind', cur.kind, 'title', cur.title,
           'description', cur.description, 'duration_min', cur.duration_min, 'resources', cur.resources,
           'planned_date', cur.planned_date,
           'moves', public.nth_working_day(r.start_date, cur.day, r.schedule_days) <> cur.planned_date,
           'has_history', exists (select 1 from public.track_entries t where t.plan_item_id = cur.id)
                       or exists (select 1 from public.daily_report_items ri where ri.plan_item_id = cur.id))
         order by cur.pos), '[]'::jsonb)
    into v_items
    from cur;
  return jsonb_build_object('course_code', r.code, 'duration_days', r.duration_days, 'items', v_items);
end $$;

-- ---------- Replace the library roadmap (active template) ----------
create or replace function public.replace_library_roadmap(p_course_plan uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n int; k int; it jsonb; cp record; t_id uuid; t_version int; ids uuid[]; cur public.plan_template_items;
  v_kind public.plan_kind; v_title text; v_desc text; v_res jsonb; v_dur int; v_week int; v_day int;
  v_added int := 0; v_changed int := 0; v_removed int := 0; v_len int;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  n := public.roadmap_check_items(p_items);
  select p.id, p.duration_days into cp from public.course_plans p where p.id = p_course_plan for update;
  if not found then raise exception 'This plan was not found'; end if;
  if (p_items -> (n - 1) ->> 'day')::int > cp.duration_days then
    raise exception 'Day % is past the length of this % day plan', (p_items -> (n - 1) ->> 'day'), cp.duration_days;
  end if;

  select id, version into t_id, t_version from public.plan_templates where course_plan_id = p_course_plan and active for update;
  if t_id is null then
    select coalesce(max(version), 0) + 1 into t_version from public.plan_templates where course_plan_id = p_course_plan;
    insert into public.plan_templates (course_plan_id, version, active) values (p_course_plan, t_version, true) returning id into t_id;
  end if;

  select coalesce(array_agg(i.id order by i.day_offset, i.seq, i.id), '{}') into ids
    from public.plan_template_items i where i.template_id = t_id;
  v_len := coalesce(array_length(ids, 1), 0);
  -- Free the seq numbers (unique per template) before renumbering.
  update public.plan_template_items set seq = seq + 1000000 where template_id = t_id;

  for k in 1..n loop
    it := p_items -> (k - 1);
    v_kind := (it ->> 'kind')::public.plan_kind;
    v_title := btrim(it ->> 'title');
    v_desc := nullif(btrim(coalesce(it ->> 'description', '')), '');
    v_res := case when jsonb_typeof(it -> 'resources') = 'array' then it -> 'resources' else '[]'::jsonb end;
    v_dur := (it ->> 'duration_min')::int;
    v_week := (it ->> 'week')::int;
    v_day := (it ->> 'day')::int;
    if k <= v_len then
      select * into cur from public.plan_template_items where id = ids[k];
      if (cur.week, cur.day_offset, cur.kind, cur.title, cur.description, cur.resources, cur.duration_min)
         is distinct from (v_week, v_day, v_kind, v_title, v_desc, v_res, v_dur) then
        v_changed := v_changed + 1;
      end if;
      update public.plan_template_items
         set seq = k, week = v_week, day_offset = v_day, kind = v_kind, title = v_title, description = v_desc,
             resources = v_res, duration_min = v_dur
       where id = ids[k];
    else
      insert into public.plan_template_items (template_id, seq, week, day_offset, kind, title, description, resources, duration_min)
      values (t_id, k, v_week, v_day, v_kind, v_title, v_desc, v_res, v_dur);
      v_added := v_added + 1;
    end if;
  end loop;

  if v_len > n then
    delete from public.plan_template_items where id = any (ids[n + 1:v_len]);
    get diagnostics v_removed = row_count;
  end if;
  update public.course_plans set updated_at = now() where id = p_course_plan;

  return jsonb_build_object('added', v_added, 'changed', v_changed, 'removed', v_removed,
                            'unchanged', least(n, v_len) - v_changed, 'version', t_version);
end $$;

-- ---------- Replace a batch roadmap (one transaction, history-safe) ----------
create or replace function public.replace_batch_roadmap(p_batch uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n int; k int; it jsonb; r record; ids uuid[]; cur public.batch_plan_items; v_len int;
  v_kind public.plan_kind; v_title text; v_desc text; v_res jsonb; v_dur int; v_date date; v_week int;
  v_added int := 0; v_changed int := 0; v_soft int := 0; v_hard int := 0; v_after int := 0; v_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  n := public.roadmap_check_items(p_items);
  select bp.id as plan_id, b.start_date, b.end_date, b.schedule_days into r
    from public.batch_plans bp join public.batches b on b.id = bp.batch_id
   where bp.batch_id = p_batch
     for update of bp;
  if not found then raise exception 'This batch has no roadmap'; end if;

  select coalesce(array_agg(i.id order by i.planned_date, i.seq, i.id), '{}') into ids
    from public.batch_plan_items i where i.batch_plan_id = r.plan_id and i.deleted_at is null;
  v_len := coalesce(array_length(ids, 1), 0);

  for k in 1..n loop
    it := p_items -> (k - 1);
    v_kind := (it ->> 'kind')::public.plan_kind;
    v_title := btrim(it ->> 'title');
    v_desc := nullif(btrim(coalesce(it ->> 'description', '')), '');
    v_res := case when jsonb_typeof(it -> 'resources') = 'array' then it -> 'resources' else '[]'::jsonb end;
    v_dur := (it ->> 'duration_min')::int;
    v_date := public.nth_working_day(r.start_date, (it ->> 'day')::int, r.schedule_days);
    v_week := public.batch_week_of(v_date, r.start_date);
    if v_date > r.end_date then v_after := v_after + 1; end if;
    if k <= v_len then
      select * into cur from public.batch_plan_items where id = ids[k];
      if (cur.planned_date, cur.kind, cur.title, cur.description, cur.resources, cur.duration_min)
         is distinct from (v_date, v_kind, v_title, v_desc, v_res, v_dur) then
        v_changed := v_changed + 1;
      end if;
      if (cur.seq, cur.week, cur.planned_date, cur.kind, cur.title, cur.description, cur.resources, cur.duration_min)
         is distinct from (k, v_week, v_date, v_kind, v_title, v_desc, v_res, v_dur) then
        update public.batch_plan_items
           set seq = k, week = v_week, planned_date = v_date, kind = v_kind, title = v_title, description = v_desc,
               resources = v_res, duration_min = v_dur
         where id = ids[k];
      end if;
    else
      insert into public.batch_plan_items (batch_plan_id, seq, week, planned_date, kind, title, description, resources, duration_min)
      values (r.plan_id, k, v_week, v_date, v_kind, v_title, v_desc, v_res, v_dur);
      v_added := v_added + 1;
    end if;
  end loop;

  -- Removed items: keep history (Daily entries, timesheet ticks, published versions) as soft deletes.
  if v_len > n then
    foreach v_id in array ids[n + 1:v_len] loop
      if exists (select 1 from public.track_entries t where t.plan_item_id = v_id)
         or exists (select 1 from public.daily_report_items ri where ri.plan_item_id = v_id)
         or exists (select 1 from public.batch_plan_versions v
                     where v.batch_plan_id = r.plan_id and v.items @> jsonb_build_array(jsonb_build_object('id', v_id))) then
        update public.batch_plan_items set deleted_at = now() where id = v_id;
        v_soft := v_soft + 1;
      else
        delete from public.batch_plan_items where id = v_id;
        v_hard := v_hard + 1;
      end if;
    end loop;
  end if;

  if v_added + v_changed + v_soft + v_hard > 0 then
    update public.batch_plans set has_unpublished_changes = true, updated_at = now() where id = r.plan_id;
  end if;

  return jsonb_build_object('added', v_added, 'changed', v_changed, 'removed', v_soft + v_hard,
                            'soft_deleted', v_soft, 'hard_deleted', v_hard,
                            'unchanged', least(n, v_len) - v_changed, 'after_end', v_after);
end $$;

-- ---------- Timesheet number (internal: the callers decide who may issue) ----------
create or replace function public.timesheet_number(p_track text) returns text
language plpgsql volatile security definer set search_path = public as $$
declare pat text; tok jsonb; sc text; n int;
begin
  select pattern into pat from public.numbering_schemes where kind = 'doc:timesheet';
  if pat is null then raise exception 'No numbering scheme for doc:timesheet'; end if;
  tok := jsonb_build_object('AY', public.academic_year_label(now()), 'TRACK', coalesce(nullif(p_track, ''), 'GN'));
  sc := public.format_code(pat, tok, null);
  insert into public.number_sequences as ns (kind, scope, last_value) values ('doc:timesheet', sc, 1)
  on conflict (kind, scope) do update set last_value = ns.last_value + 1
  returning last_value into n;
  return public.format_code(pat, tok, n);
end $$;

-- ---------- Build + issue a timesheet (internal) ----------
-- The caller has checked the role and resolved the signatory. get_work_report() checks again who may
-- see the enrolment (students: own, EOD % >= minimum, never from the roadmap) and logs a roadmap fill.
create or replace function public.make_timesheet(p_enrollment uuid, p_fill boolean, p_reason text, p_signatory uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_admin boolean := public.is_admin();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_rep jsonb; v_days jsonb; v_source text; v_data jsonb; v_text text; v_mentor text; v_org text;
  e record; tpl record; sig record;
  v_prev uuid; v_prev_version int; v_prev_num text; v_prev_days jsonb;
  v_doc uuid; v_num text; v_tok text;
begin
  v_rep := public.get_work_report(p_enrollment, coalesce(p_fill, false), v_reason);
  -- Feedback is the team's note to the student; it is not part of the timesheet.
  select coalesce(jsonb_agg(d - 'feedback' order by o), '[]'::jsonb) into v_days
    from jsonb_array_elements(v_rep -> 'days') with ordinality as x(d, o);
  v_rep := (v_rep - 'feedback') || jsonb_build_object('days', v_days);
  v_source := case when exists (select 1 from jsonb_array_elements(v_days) d where d ->> 'source' = 'plan')
                   then 'log+plan' else 'log' end;

  select en.id, en.student_id, en.start_date, en.end_date, s.name_on_documents, b.code as batch_code, b.coordinator_id,
         c.code as course_code, c.name as course_name, cp.duration_days
    into e
    from public.enrollments en
    join public.students s on s.id = en.student_id
    join public.batches b on b.id = en.batch_id
    join public.course_plans cp on cp.id = b.course_plan_id
    join public.courses c on c.id = cp.course_id
   where en.id = p_enrollment;
  if not found then raise exception 'Enrolment not found'; end if;

  select id, version, title, body into tpl from public.document_templates where type = 'timesheet' and active;
  if not found then
    raise exception 'There is no active timesheet template. An owner can add one in Settings, Templates.';
  end if;
  select id, name, title, title_on_docs, signature_data into sig from public.signatories where id = p_signatory and is_active;
  if not found then raise exception 'No signatory is set up yet. An owner can add one in Settings, Signatories.'; end if;
  select nullif(btrim(p.full_name), '') into v_mentor from public.profiles p where p.id = e.coordinator_id;
  select nullif(btrim(org_name), '') into v_org from public.org_settings where id = 1;
  v_org := coalesce(v_org, 'Quellflow Technologies LLP');

  v_text := replace(tpl.body, E'\\n', E'\n');
  v_text := replace(v_text, '{name}', btrim(e.name_on_documents));
  v_text := replace(v_text, '{programme}', e.course_name || ', ' || e.duration_days || ' days');
  v_text := replace(v_text, '{batch}', e.batch_code);
  v_text := replace(v_text, '{start_date}', to_char(e.start_date, 'DD Mon YYYY'));
  v_text := replace(v_text, '{end_date}', to_char(e.end_date, 'DD Mon YYYY'));
  v_text := replace(v_text, '{issue_date}', to_char(public.today_ist(), 'DD Mon YYYY'));
  v_text := replace(v_text, '{org_name}', v_org);

  v_data := jsonb_build_object(
    'name', btrim(e.name_on_documents),
    'title', case when v_source = 'log' then tpl.title else tpl.title || ' (prepared from the assigned roadmap)' end,
    'text', btrim(v_text),
    'issue_date', public.today_ist(),
    'org_name', v_org,
    'template_version', tpl.version,
    'programme', e.course_name || ', ' || e.duration_days || ' days',
    'role', e.course_name,
    'batch', e.batch_code,
    'start_date', e.start_date,
    'end_date', e.end_date,
    'signatory', sig.name,
    'signatory_title', coalesce(nullif(btrim(sig.title_on_docs), ''), sig.title),
    'source', v_source,
    'report', v_rep)
    || case when v_mentor is not null then jsonb_build_object('mentor', v_mentor) else '{}'::jsonb end
    || case when sig.signature_data is not null then jsonb_build_object('signature', sig.signature_data) else '{}'::jsonb end;

  -- The last valid timesheet of this enrolment from the same source: superseded by the new one,
  -- or (student, unchanged log) handed back as is.
  select d.id, d.version, d.number, d.data #> '{report,days}' into v_prev, v_prev_version, v_prev_num, v_prev_days
    from public.documents d
   where d.enrollment_id = p_enrollment and d.type = 'timesheet' and d.status in ('issued', 'accepted')
     and coalesce(d.data ->> 'source', 'log') = v_source
   order by d.issued_at desc nulls last, d.created_at desc
   limit 1;
  if v_prev is not null and not v_admin and v_prev_days = v_days then
    return jsonb_build_object('id', v_prev, 'number', v_prev_num, 'reused', true);
  end if;

  insert into public.documents (type, template_id, student_id, enrollment_id, data, issue_note, supersedes_id, version)
  values ('timesheet', tpl.id, e.student_id, e.id, v_data, case when v_admin then v_reason end, v_prev,
          coalesce(v_prev_version, 0) + 1)
  returning id into v_doc;

  v_num := public.timesheet_number(e.course_code);
  v_tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  update public.documents
     set number = v_num, verify_token = v_tok, content_hash = encode(sha256(convert_to(v_data::text, 'UTF8')), 'hex'),
         status = 'issued', issued_at = now(), issued_by = (select auth.uid()), signatory_id = sig.id
   where id = v_doc;
  if v_prev is not null then
    update public.documents set status = 'superseded' where id = v_prev and status in ('issued', 'accepted');
  end if;
  return jsonb_build_object('id', v_doc, 'number', v_num, 'reused', false);
end $$;

-- ---------- Admin: issue a timesheet (own log, optionally filled from the roadmap with a reason) ----------
create or replace function public.issue_timesheet(
  p_enrollment uuid, p_fill boolean default false, p_reason text default null, p_signatory uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_sig uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_enrollment is null then raise exception 'Pick an enrolment'; end if;
  if coalesce(p_fill, false) and nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'Give a reason to fill days from the roadmap';
  end if;
  select id into v_sig from public.signatories where profile_id = (select auth.uid()) and is_active;
  if p_signatory is not null and p_signatory is distinct from v_sig then
    if not public.is_owner() then raise exception 'You can only sign as yourself' using errcode = '42501'; end if;
    select id into v_sig from public.signatories where id = p_signatory and is_active;
  end if;
  if v_sig is null then
    raise exception 'No signature is linked to your account. An owner can add it in Settings, Signatories.';
  end if;
  return public.make_timesheet(p_enrollment, coalesce(p_fill, false), p_reason, v_sig);
end $$;

-- ---------- Student: own-log timesheet (issue or reuse) ----------
create or replace function public.issue_my_timesheet(p_enrollment uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_sig uuid;
begin
  if public.is_admin() or public.my_student_id() is null or p_enrollment is null
     or not public.is_my_enrollment(p_enrollment) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select s.id into v_sig
    from public.enrollments e
    join public.batches b on b.id = e.batch_id
    join public.signatories s on s.profile_id = b.coordinator_id and s.is_active
   where e.id = p_enrollment;
  if v_sig is null then
    select id into v_sig from public.signatories where is_active order by sort, created_at limit 1;
  end if;
  if v_sig is null then
    raise exception 'Your timesheet cannot be signed yet. Ask the Quellflow team for it.';
  end if;
  return public.make_timesheet(p_enrollment, false, null, v_sig);
end $$;

-- ---------- Grants ----------
revoke all on function public.roadmap_check_items(jsonb), public.batch_week_of(date, date),
  public.get_batch_roadmap(uuid), public.replace_library_roadmap(uuid, jsonb), public.replace_batch_roadmap(uuid, jsonb),
  public.timesheet_number(text), public.make_timesheet(uuid, boolean, text, uuid),
  public.issue_timesheet(uuid, boolean, text, uuid), public.issue_my_timesheet(uuid) from public, anon, authenticated;
grant execute on function public.get_batch_roadmap(uuid), public.replace_library_roadmap(uuid, jsonb),
  public.replace_batch_roadmap(uuid, jsonb), public.issue_timesheet(uuid, boolean, text, uuid),
  public.issue_my_timesheet(uuid) to authenticated, service_role;
