-- =====================================================================
-- docs/22 §11.1 · Programs (pricing tiers) = what the student buys.
--   programs:                code, name, tagline, price_inr, badge, best_for, benefits, entitlements, sort, active
--   enrollments.program_id:  required for paid students (guard_enrollments); free/stipend may carry one
--   students.planned_program_id: pre-fills Assign (like planned_course_plan_id)
--   assign_student(..., p_program): fee snapshot = program price (course plan fee only for a legacy caller)
--   enrollment_changes:      'program' changes are logged with the reason
--   course_certificate:      numbering + template; guard_documents: completed enrolment (owner early with a reason)
--   experience letter:       program entitlement experience_letter or a stipend enrolment (owner override with a reason)
-- Students read their own program through v_my_programs (no price). Prices are admin only.
-- =====================================================================

-- ---------- Entitlements: known keys only; project = none | ready_made | live; the rest true/false ----------
create or replace function public.program_entitlements_ok(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select jsonb_typeof(p) = 'object'
     and not exists (select 1 from jsonb_object_keys(p) k
                      where k not in ('course_certificate', 'internship_certificate', 'project', 'mentor', 'weekly_meeting',
                                      'task_tracking', 'verified_timesheet', 'experience_letter'))
     and coalesce(p ->> 'project', 'none') in ('none', 'ready_made', 'live')
     and not exists (select 1 from jsonb_each(p) x where x.key <> 'project' and jsonb_typeof(x.value) <> 'boolean')
$$;
revoke all on function public.program_entitlements_ok(jsonb) from public, anon;
grant execute on function public.program_entitlements_ok(jsonb) to authenticated, service_role;

-- ---------- Programs ----------
create table public.programs (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  name          text not null check (btrim(name) <> '' and char_length(name) <= 80),
  tagline       text check (tagline is null or char_length(tagline) <= 200),
  price_inr     int  not null check (price_inr between 0 and 10000000),
  badge         text check (badge is null or char_length(badge) <= 40),
  best_for      text check (best_for is null or char_length(best_for) <= 300),
  benefits      text[] not null default '{}' check (cardinality(benefits) <= 30),
  entitlements  jsonb not null default '{}'::jsonb check (public.program_entitlements_ok(entitlements)),
  sort          int  not null default 0,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid default auth.uid()
);
create trigger programs_updated before update on public.programs for each row execute function public.set_updated_at();
create trigger audit_programs after insert or update or delete on public.programs for each row execute function public.audit_row();

insert into public.programs (code, name, tagline, price_inr, badge, best_for, benefits, entitlements, sort) values
  ('basic', 'Basic Internship', 'Self-paced learning and basic documentation', 499, 'Budget friendly',
   'Students who want to learn at their own pace and get the basic documents',
   array['Self-paced recorded content', 'Internship learning modules', 'Offer letter (on selection)',
         'Course completion certificate', 'Internship certificate (if requirements are met)'],
   '{"course_certificate": true, "internship_certificate": true, "project": "none", "mentor": false, "weekly_meeting": false,
     "task_tracking": false, "verified_timesheet": false, "experience_letter": false}'::jsonb, 1),
  ('complete', 'Complete Internship', 'Learning + project for college submission', 1499, 'Most popular',
   'Students who need a project, report and PPT for college submission',
   array['Everything in Basic', 'Domain-specific project', 'Source code and files', 'SRS and project report', 'Project PPT',
         'Activity log / timesheet template', 'College submission guide'],
   '{"course_certificate": true, "internship_certificate": true, "project": "ready_made", "mentor": false, "weekly_meeting": false,
     "task_tracking": false, "verified_timesheet": false, "experience_letter": false}'::jsonb, 2),
  ('mentorship', 'Mentorship Internship', 'Learn, build and grow with guidance', 2999, 'Guided support',
   'Students who want a mentor, live project work and an experience letter',
   array['Everything in Complete', 'Mentor support (text and virtual)', 'Weekly progress meeting', 'Task tracking and review',
         'Live project opportunity (if available)', 'Verified timesheet and experience letter'],
   '{"course_certificate": true, "internship_certificate": true, "project": "live", "mentor": true, "weekly_meeting": true,
     "task_tracking": true, "verified_timesheet": true, "experience_letter": true}'::jsonb, 3)
on conflict (code) do nothing;

alter table public.programs enable row level security;
create policy "programs: admin read" on public.programs for select to authenticated using (public.is_admin());
create policy "programs: admin insert" on public.programs for insert to authenticated with check (public.is_admin());
create policy "programs: admin update" on public.programs for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "programs: admin delete" on public.programs for delete to authenticated using (public.is_admin());
-- No student policy: students read their own program (without the price) through v_my_programs.
revoke all on public.programs from anon, authenticated;
grant select, insert, update, delete on public.programs to authenticated;
grant all on public.programs to service_role;

-- ---------- Enrolments and students carry a program ----------
alter table public.enrollments add column program_id uuid references public.programs (id);
create index enrollments_program_idx on public.enrollments (program_id) where program_id is not null;
alter table public.students add column planned_program_id uuid references public.programs (id);

alter table public.enrollment_changes drop constraint enrollment_changes_change_check;
alter table public.enrollment_changes add constraint enrollment_changes_change_check
  check (change in ('type', 'fee', 'batch', 'dates', 'status', 'program'));

-- ---------- guard_enrollments: the WHOLE function from 0003; program rules added ----------
-- Paid needs a program. Paid enrolments made before programs (no program) keep working until their
-- type or program is changed. A new or changed program must be active. A program change needs a reason and is logged.
create or replace function public.guard_enrollments() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.student_state; bs public.batch_status; cap int; open_count int; check_seat boolean; became_stipend_active boolean;
        program_changed boolean; old_code text; new_code text;
begin
  if tg_op = 'INSERT' then
    check_seat := true;
    became_stipend_active := new.status = 'active' and new.type = 'stipend';
    program_changed := new.program_id is not null;
  else
    check_seat := new.batch_id <> old.batch_id
                  or (new.status in ('assigned', 'active') and old.status not in ('assigned', 'active'));
    became_stipend_active := new.status = 'active' and new.type = 'stipend' and (old.status <> 'active' or old.type <> 'stipend');
    program_changed := new.program_id is distinct from old.program_id;
  end if;
  if check_seat then
    select state into st from public.students where id = new.student_id;
    if st = 'archived' then raise exception 'Archived students cannot be assigned to a batch'; end if;
    select status, capacity into bs, cap from public.batches where id = new.batch_id;
    if bs in ('completed', 'cancelled') then raise exception 'This batch is %', bs; end if;
    select count(*) into open_count from public.enrollments
     where batch_id = new.batch_id and status in ('assigned', 'active') and id <> new.id;
    if open_count >= cap and coalesce(btrim(new.capacity_override_reason), '') = '' then
      raise exception 'The batch is full (% of % seats). Give a reason to go over capacity.', open_count, cap;
    end if;
  end if;

  if became_stipend_active
     and not exists (select 1 from public.stipend_agreements a where a.enrollment_id = new.id) then
    raise exception 'A stipend enrolment needs a stipend agreement before it becomes active';
  end if;

  if new.type = 'paid' and new.program_id is null
     and (tg_op = 'INSERT' or old.type <> 'paid' or old.program_id is not null) then
    raise exception 'Pick a program for a paid student';
  end if;
  if program_changed and not exists (select 1 from public.programs p where p.id = new.program_id and p.active) then
    raise exception 'That program is not offered any more. Pick an active program.';
  end if;

  if tg_op = 'UPDATE' then
    if new.type <> old.type or new.fee_inr is distinct from old.fee_inr or new.batch_id <> old.batch_id or program_changed then
      if coalesce(btrim(new.change_reason), '') = '' then
        raise exception 'A reason is required to change the student type, program, fee or batch';
      end if;
    end if;
    if new.type <> old.type then
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'type', old.type::text, new.type::text, new.change_reason);
    end if;
    if program_changed then
      select code into old_code from public.programs where id = old.program_id;
      select code into new_code from public.programs where id = new.program_id;
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'program', old_code, new_code, new.change_reason);
    end if;
    if new.fee_inr is distinct from old.fee_inr then
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'fee', old.fee_inr::text, new.fee_inr::text, new.change_reason);
    end if;
    if new.batch_id <> old.batch_id then
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'batch', old.batch_id::text, new.batch_id::text, new.change_reason);
    end if;
    if new.status <> old.status then
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'status', old.status::text, new.status::text, coalesce(new.change_reason, new.exit_reason));
    end if;
    if (new.start_date, new.end_date) is distinct from (old.start_date, old.end_date) then
      insert into public.enrollment_changes (enrollment_id, change, from_value, to_value, reason)
      values (new.id, 'dates', old.start_date || '..' || old.end_date, new.start_date || '..' || new.end_date, new.change_reason);
    end if;
  end if;
  new.change_reason := null;
  return new;
end $$;

-- ---------- assign_student: + p_program (last, default null). Old positional / named calls keep working ----------
-- Fee snapshot = the given fee, else the program price, else (legacy caller, no program) the course plan fee.
-- A paid student without a program is refused by guard_enrollments.
drop function if exists public.assign_student(uuid, uuid, public.student_type, int, text, int, text, text);
create or replace function public.assign_student(
  p_student uuid, p_batch uuid, p_type public.student_type,
  p_fee int default null, p_free_reason text default null,
  p_stipend_monthly int default null, p_stipend_note text default null,
  p_capacity_reason text default null, p_program uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare b public.batches; pr public.programs; v_fee int; v_id uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into b from public.batches where id = p_batch;
  if not found then raise exception 'Batch not found'; end if;
  if p_program is not null then
    select * into pr from public.programs where id = p_program;
    if not found then raise exception 'Program not found'; end if;
  end if;
  if p_type = 'paid' then
    v_fee := coalesce(p_fee, pr.price_inr, (select fee_inr from public.course_plans where id = b.course_plan_id));
  end if;
  insert into public.enrollments (student_id, batch_id, type, start_date, end_date, fee_inr, free_reason, approved_by,
                                  capacity_override_reason, program_id)
  values (p_student, p_batch, p_type, b.start_date, b.end_date, v_fee, p_free_reason,
          case when p_type = 'free' then (select auth.uid()) end, p_capacity_reason, p_program)
  returning id into v_id;
  if p_type = 'stipend' and p_stipend_monthly is not null then
    insert into public.stipend_agreements (enrollment_id, monthly_inr, from_month, agreed_note)
    values (v_id, p_stipend_monthly, date_trunc('month', b.start_date)::date, p_stipend_note);
  end if;
  insert into public.activities (student_id, enrollment_id, kind, summary)
  values (p_student, v_id, 'system', 'Assigned to ' || b.code || ' as ' || p_type || coalesce(', ' || pr.name, ''));
  return v_id;
end $$;
revoke all on function public.assign_student(uuid, uuid, public.student_type, int, text, int, text, text, uuid) from public, anon;
grant execute on function public.assign_student(uuid, uuid, public.student_type, int, text, int, text, text, uuid)
  to authenticated, service_role;

-- ---------- Student's own program (no price) ----------
-- Runs as the view owner and filters rows itself (like v_my_enrollments / v_my_projects).
create view public.v_my_programs as
select e.id as enrollment_id, p.code, p.name, p.tagline, p.badge, p.best_for, p.benefits, p.entitlements
  from public.enrollments e
  join public.programs p on p.id = e.program_id
 where e.student_id = public.my_student_id()
   and e.status in ('assigned', 'active', 'completed', 'not_completed');
revoke all on public.v_my_programs from anon, authenticated;
grant select on public.v_my_programs to authenticated;

-- ---------- Course completion certificate: number and template ----------
insert into public.numbering_schemes (kind, pattern) values
  ('doc:course_certificate', 'QF-CRS-{AY}-{TRACK}-{SEQ:4}')
on conflict (kind) do nothing;

insert into public.document_templates (type, version, title, body, requires_acceptance) values
  ('course_certificate', 1, 'Course completion certificate',
   'This is to certify that {name} has completed the course {programme} from {start_date} to {end_date}.\n\n[Wording pending owner approval]', false)
on conflict (type, version) do nothing;

-- ---------- Issuing rules: the WHOLE guard_documents from 0010; course_certificate and experience added ----------
create or replace function public.guard_documents() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  allowed text[] := array['status', 'revoked_at', 'revoked_reason', 'pdf_saved', 'shared_via', 'shared_at', 'updated_at'];
  en public.enrollment_status;
  has_note boolean;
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
      end if;
    end if;
  end if;
  return new;
end $$;
