-- Pending small fixes (docs/23 §8 "Known small items").
--   1. new_plan_share_token(): an admin makes a new share link for a library plan; the old link stops working.
--   2. issue_document(): project certificates use track code PR (was CO, left from "college project").

-- ---------- 1. New share link for a library plan ----------
create or replace function public.new_plan_share_token(p_plan uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_tok text;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  v_tok := replace(gen_random_uuid()::text, '-', '');
  update public.course_plans set share_token = v_tok where id = p_plan;
  if not found then raise exception 'Plan not found'; end if;
  return v_tok;
end $$;
revoke all on function public.new_plan_share_token(uuid) from public, anon;
grant execute on function public.new_plan_share_token(uuid) to authenticated;

-- ---------- 2. issue_document: project certificates use track PR ----------
-- Whole function redefined from 20261128000006_documents_v2.sql; only the track code changed.
create or replace function public.issue_document(p_document uuid, p_content_hash text, p_signatory uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.documents; v_track text; v_num text; v_tok text; v_sig uuid;
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.documents where id = p_document for update;
  if not found then raise exception 'Document not found'; end if;
  if d.status <> 'draft' then raise exception 'Only drafts can be issued'; end if;
  if p_content_hash is null or p_content_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid content hash'; end if;

  select id into v_sig from public.signatories where profile_id = (select auth.uid()) and is_active;
  if p_signatory is not null and p_signatory is distinct from v_sig then
    if not public.is_owner() then raise exception 'You can only sign as yourself' using errcode = '42501'; end if;
    select id into v_sig from public.signatories where id = p_signatory and is_active;
  end if;
  if v_sig is null then
    raise exception 'No signature is linked to your account. An owner can add it in Settings, Signatories.';
  end if;

  v_track := case
    when d.type = 'project_certificate' then 'PR'
    when d.type in ('participation', 'appreciation', 'custom_certificate') then 'GN'
    else coalesce((select c.code from public.enrollments e join public.batches b on b.id = e.batch_id
                     join public.course_plans p on p.id = b.course_plan_id join public.courses c on c.id = p.course_id
                    where e.id = d.enrollment_id), 'GN') end;
  v_num := public.next_code('doc:' || d.type::text, jsonb_build_object('TRACK', v_track));
  v_tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  update public.documents
     set number = v_num, verify_token = v_tok, content_hash = p_content_hash, status = 'issued',
         issued_at = now(), issued_by = (select auth.uid()), signatory_id = v_sig
   where id = p_document;
  if d.supersedes_id is not null then
    update public.documents set status = 'superseded' where id = d.supersedes_id and status in ('issued', 'accepted');
  end if;
  return jsonb_build_object('number', v_num, 'verify_token', v_tok, 'signatory_id', v_sig);
end $$;
grant execute on function public.issue_document(uuid, text, uuid) to authenticated;
