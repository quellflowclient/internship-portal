-- =====================================================================
-- v2.5 · Projects (docs/22 §5, §6, §9 D3 and D6).
--   Kinds: college → ready_made (built by our team, students only use it), + internship (built in the batch).
--   College fields move from the project to the member row: many students from different
--   colleges use the same ready-made project, each in their own term.
--   Members: role builder | user (ready-made → user only). Tasks: sprint, assignee must be a builder,
--   none on ready-made projects. Students read their own projects (client fields hidden) and
--   move their own tasks todo → doing → review; an admin sets done.
--   Project certificate: builders on a non-ready-made project only.
-- There are no live projects yet, so columns are dropped and renamed directly.
-- Note: a new enum value cannot be used as a typed literal in the same transaction, so 'internship'
-- appears only inside function bodies (checked at run time) and as text.
-- =====================================================================

-- ---------- Kinds ----------
alter type public.project_kind rename value 'college' to 'ready_made';
alter type public.project_kind add value if not exists 'internship';

update public.numbering_schemes set kind = 'project:ready_made', pattern = 'PRJ-RM-{SEQ:4}' where kind = 'project:college';
insert into public.numbering_schemes (kind, pattern) values
  ('project:ready_made', 'PRJ-RM-{SEQ:4}'),
  ('project:internship', 'PRJ-IS-{SEQ:4}')
on conflict (kind) do nothing;

-- ---------- Projects: tech stack and "built by"; college fields leave ----------
drop view if exists public.v_project_list;

alter table public.projects
  add column tech_stack text[] not null default '{}' check (cardinality(tech_stack) <= 30),
  add column built_by   text check (built_by is null or length(built_by) <= 200),
  drop column college_name,
  drop column guide_name,
  drop column submission_due,
  drop column report_status;

-- ---------- Members: builder | user, term and the college fields ----------
-- The old free-text role ("Developer") is replaced; the contribution note keeps that detail.
alter table public.project_members drop column role;
alter table public.project_members
  add column role           text not null default 'builder' check (role in ('builder', 'user')),
  add column term           text check (term is null or length(term) <= 40),
  add column college_name   text check (college_name is null or length(college_name) <= 160),
  add column guide_name     text check (guide_name is null or length(guide_name) <= 120),
  add column submission_due date,
  add column report_status  public.report_status,
  add column note           text check (note is null or length(note) <= 1000);

-- ---------- Tasks: sprint ----------
alter table public.project_tasks
  add column sprint int check (sprint > 0);
create index if not exists project_tasks_assignee_idx on public.project_tasks (assignee_student_id);

-- ---------- Guard: projects (same as 0008, plus "an internship project needs a batch") ----------
create or replace function public.guard_projects() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind::text = 'internship' and new.batch_id is null then
    raise exception 'An internship project needs a batch';
  end if;

  if tg_op = 'INSERT' then
    if new.code is null or btrim(new.code) = '' then
      new.code := public.next_code('project:' || new.kind::text);
    end if;
    if new.status not in ('planned', 'active') then
      raise exception 'A new project starts as planned or active';
    end if;
    new.archived_at := null;
    return new;
  end if;

  if new.code <> old.code then raise exception 'The project code cannot change'; end if;
  if new.kind <> old.kind then raise exception 'The project kind cannot change. Create a new project instead.'; end if;
  if old.archived_at is not null and new.archived_at is not null then
    raise exception 'This project is archived. Restore it before changing it.';
  end if;
  if new.status <> old.status and not (
       (old.status = 'planned'   and new.status in ('active', 'cancelled'))
    or (old.status = 'active'    and new.status in ('completed', 'on_hold', 'cancelled'))
    or (old.status = 'on_hold'   and new.status in ('active', 'cancelled'))
    or (old.status = 'completed' and new.status = 'active')
    or (old.status = 'cancelled' and new.status = 'planned')) then
    raise exception 'A project cannot go from % to %', old.status, new.status;
  end if;
  return new;
end $$;

-- ---------- Guard: members (NDA for client projects; ready-made → user only) ----------
create or replace function public.guard_project_members() returns trigger
language plpgsql security definer set search_path = public as $$
declare k public.project_kind;
begin
  select kind into k from public.projects where id = new.project_id;
  if k = 'client'
     and not exists (select 1 from public.documents d
                      where d.student_id = new.student_id and d.type = 'consent' and d.status = 'accepted') then
    raise exception 'Client project members must accept the NDA consent first';
  end if;
  if k = 'ready_made' and new.role <> 'user' then
    raise exception 'Students on a ready-made project are users, not builders';
  end if;
  -- A builder who becomes a user keeps no tasks (the tasks stay, unassigned).
  if tg_op = 'UPDATE' and old.role = 'builder' and new.role = 'user' then
    update public.project_tasks set assignee_student_id = null
     where project_id = new.project_id and assignee_student_id = new.student_id;
  end if;
  return new;
end $$;

-- ---------- Guard: tasks (no tasks on ready-made; assignee is a builder; students only move status) ----------
create or replace function public.guard_project_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  k public.project_kind;
  me uuid;
  keep text[] := array['status', 'updated_at'];
begin
  select kind into k from public.projects where id = new.project_id;
  if k = 'ready_made' then
    raise exception 'A ready-made project has no tasks';
  end if;
  if new.assignee_student_id is not null and not exists (
      select 1 from public.project_members m
       where m.project_id = new.project_id and m.student_id = new.assignee_student_id and m.role = 'builder') then
    raise exception 'The assignee must be a builder on this project';
  end if;

  -- D6: a student changes only the status of their own task, between todo, doing and review.
  if tg_op = 'UPDATE' and not (public.is_admin() or public.is_service()) then
    me := public.my_student_id();
    if me is null or old.assignee_student_id is distinct from me then
      raise exception 'not allowed' using errcode = '42501';
    end if;
    if (to_jsonb(new) - keep) is distinct from (to_jsonb(old) - keep) then
      raise exception 'Students can change only the task status';
    end if;
    if old.status not in ('todo', 'doing', 'review') or new.status not in ('todo', 'doing', 'review') then
      raise exception 'Only an admin can mark a task done or reopen it';
    end if;
  end if;
  return new;
end $$;

-- ---------- Issuing rules: the WHOLE guard_documents from 0006; only the project_certificate branch changed ----------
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

-- ---------- Student access ----------
-- True when the signed-in student is on this (not archived) project.
create or replace function public.is_my_project(p_project uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.project_members m join public.projects p on p.id = m.project_id
                  where m.project_id = p_project and m.student_id = public.my_student_id() and p.archived_at is null)
$$;
revoke all on function public.is_my_project(uuid) from public, anon;
grant execute on function public.is_my_project(uuid) to authenticated, service_role;

create policy "project_tasks: student read own projects" on public.project_tasks for select to authenticated
  using (public.is_my_project(project_id));
-- Columns and status moves are limited by guard_project_tasks() (D6).
create policy "project_tasks: student update own status" on public.project_tasks for update to authenticated
  using (assignee_student_id = public.my_student_id() and public.is_my_project(project_id))
  with check (assignee_student_id = public.my_student_id());

-- The student's own window on projects: runs as the view owner and filters rows itself (like v_my_enrollments).
-- No client name or contact, no hours, no admin note.
create view public.v_my_projects as
select p.id, p.code, p.name, p.kind, p.status, p.description, p.tech_stack, p.built_by,
       p.start_date, p.due_date, p.github_url, p.github_visibility, p.demo_url, p.docs_url,
       b.code as batch_code,
       m.role, m.term, m.college_name, m.guide_name, m.submission_due, m.report_status
  from public.project_members m
  join public.projects p on p.id = m.project_id
  left join public.batches b on b.id = p.batch_id
 where m.student_id = public.my_student_id()
   and p.archived_at is null;

revoke all on public.v_my_projects from anon, authenticated;
grant select on public.v_my_projects to authenticated;

-- ---------- Admin list view (Projects list, KPIs, batch Projects tab) ----------
-- due_on: the project due date or the next pending college submission of a member, whichever is first.
-- in_use: members with a term (who used it in which term).
create view public.v_project_list with (security_invoker = true) as
select p.id, p.code, p.name, p.kind, p.status, p.batch_id, b.code as batch_code,
       p.start_date, p.due_date, p.github_url, p.tech_stack, p.built_by, p.archived_at, p.created_at,
       ms.next_submission as next_submission_due,
       least(p.due_date, ms.next_submission) as due_on,
       coalesce(ms.report_pending, false) as report_pending,
       coalesce(ms.members, 0) as members,
       coalesce(ms.builders, 0) as builders,
       coalesce(ms.users, 0) as users,
       coalesce(ms.in_use, 0) as in_use,
       ms.member_names, ms.builder_names, ms.user_terms, ms.colleges,
       coalesce(ts.tasks_total, 0) as tasks_total,
       coalesce(ts.tasks_done, 0) as tasks_done,
       ts.sprints
  from public.projects p
  left join public.batches b on b.id = p.batch_id
  left join lateral (
    select count(*)::int as members,
           (count(*) filter (where m.role = 'builder'))::int as builders,
           (count(*) filter (where m.role = 'user'))::int as users,
           (count(*) filter (where m.term is not null))::int as in_use,
           string_agg(s.full_name, ', ' order by s.full_name) as member_names,
           string_agg(s.full_name, ', ' order by s.full_name) filter (where m.role = 'builder') as builder_names,
           string_agg(s.full_name || coalesce(' (' || m.term || ')', ''), ', ' order by m.term desc nulls last, s.full_name)
             filter (where m.role = 'user') as user_terms,
           string_agg(distinct m.college_name, ', ') as colleges,
           min(m.submission_due) filter (where m.submission_due >= public.today_ist()
             and coalesce(m.report_status::text, 'not_started') in ('not_started', 'draft', 'reviewed')) as next_submission,
           bool_or(m.submission_due is not null
             and coalesce(m.report_status::text, 'not_started') in ('not_started', 'draft', 'reviewed')) as report_pending
      from public.project_members m
      join public.students s on s.id = m.student_id
     where m.project_id = p.id) ms on true
  left join lateral (
    select count(*)::int as tasks_total,
           (count(*) filter (where t.status = 'done'))::int as tasks_done,
           max(t.sprint) as sprints
      from public.project_tasks t
     where t.project_id = p.id) ts on true;

revoke all on public.v_project_list from anon, authenticated;
grant select on public.v_project_list to authenticated;
