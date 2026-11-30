-- =====================================================================
-- HTML document designs (docs/22 §12.5, docs/20 §2).
--
--   org_settings: tagline and contact_phone, printed in the header and footer of every HTML document
--     (with org_name, address, contact_email, website). Only empty values are filled (from the owner's
--     designs); an address already saved stays. The owner edits them in Settings, Organisation.
--   kpi_assessment (QF-KPI) and project_submission (QF-PSR): numbering, templates, and guard_documents:
--     both need an enrolment of the same student.
--   The design wording lives in src/server/documents/html/templates/*.html. The values printed on a
--   document (student, enrolment, signatory, organisation and the fields typed when issuing) are frozen
--   in documents.data.fields, like every other snapshot value. Never money: the stipend line prints
--   "as per the agreed terms".
--   guard_documents: the WHOLE latest version (20261201000003) + the two new types.
-- =====================================================================

alter table public.org_settings
  add column if not exists tagline text default 'Build Beyond Limits.' check (tagline is null or length(tagline) <= 80),
  add column if not exists contact_phone text check (contact_phone is null or length(contact_phone) <= 30);

update public.org_settings set
  tagline       = coalesce(tagline, 'Build Beyond Limits.'),
  address       = coalesce(address, 'Ahmedabad, Gujarat, India'),
  contact_email = coalesce(contact_email, 'contact@quellflow.com'),
  website       = coalesce(website, 'quellflow.com')
where id = 1;

insert into public.numbering_schemes (kind, pattern) values
  ('doc:kpi_assessment',     'QF-KPI-{AY}-{TRACK}-{SEQ:4}'),
  ('doc:project_submission', 'QF-PSR-{AY}-{TRACK}-{SEQ:4}')
on conflict (kind) do nothing;

insert into public.document_templates (type, version, title, body, requires_acceptance) values
  ('kpi_assessment', 1, 'Internship KPI assessment',
   'KPI assessment of {name}, {programme}, batch {batch}.\n\nThe wording is in the HTML design (kpi_assessment).', false),
  ('project_submission', 1, 'Final project submission',
   'Final project submission of {name}, {programme}, batch {batch}.\n\nThe wording is in the HTML design (project_submission).', false)
on conflict (type, version) do nothing;

-- ---------- Issuing rules: the WHOLE guard_documents from 20261201000003; kpi_assessment and project_submission added ----------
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
      elsif new.type in ('kpi_assessment', 'project_submission') then
        if new.enrollment_id is null or not exists (
            select 1 from public.enrollments e where e.id = new.enrollment_id and e.student_id = new.student_id) then
          raise exception 'A % needs an enrolment of this student',
            case new.type when 'kpi_assessment' then 'KPI assessment' else 'project submission' end;
        end if;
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

