-- =====================================================================
-- Step G – daily cron run log + digest settings (docs/19 §9, docs/22 §8).
-- run_daily_cron() is what /api/cron/daily calls (service role, 09:00 IST): it logs one row in
-- cron_runs and runs daily_job_at(). Every step is idempotent, so a second run on the same day
-- changes nothing more (it only adds another log row).
-- daily_job() keeps its signature and now delegates to daily_job_at(today).
-- =====================================================================

-- ---------- Run log ----------
create table public.cron_runs (
  id           uuid primary key default gen_random_uuid(),
  ran_on       date not null,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  steps        jsonb not null default '{}'::jsonb,
  error        text
);
create index cron_runs_ran_on_idx on public.cron_runs (ran_on desc, started_at desc);

alter table public.cron_runs enable row level security;
create policy "cron_runs: admin read" on public.cron_runs for select to authenticated using (public.is_admin());
-- Written only by run_daily_cron() and the cron route (service role).
revoke all on public.cron_runs from anon, authenticated;
grant select on public.cron_runs to authenticated;
grant select, insert, update on public.cron_runs to service_role;

-- ---------- Digest settings (owner edits org_settings; empty list = all active admins) ----------
create or replace function public.valid_email_list(p text[]) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(cardinality(p), 0) <= 10
     and coalesce((select bool_and(e = lower(e) and e ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') from unnest(p) e), true)
$$;

alter table public.org_settings
  -- Recipients are every active admin (profiles is admin-only); no email list here,
  -- because org_settings is readable by students.
  add column digest_enabled boolean not null default false;

-- ---------- Daily job for a given day (docs/19 §9 steps 1, 2, 3, 6) ----------
create or replace function public.daily_job_at(p_on date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t date := p_on; n_batches int; n_enrol int; n_stipend int := 0; n_inv int; n_ip int;
begin
  if not (public.is_service() or public.is_owner()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if t is null or t > public.today_ist() then raise exception 'The run date cannot be in the future'; end if;

  -- 1. Batches: planned → running on the start date ("ends in 7 days" is a v_attention row).
  update public.batches set status = 'running' where status = 'planned' and start_date <= t;
  get diagnostics n_batches = row_count;

  -- 2. Enrolments: assigned → active once started and offer, T&C and consent are accepted
  --    (stipend enrolments also need a stipend agreement).
  update public.enrollments e set status = 'active'
   where e.status = 'assigned' and e.start_date <= t
     and (select count(distinct d.type) from public.documents d
           where d.enrollment_id = e.id and d.type in ('offer', 'tnc', 'consent') and d.status = 'accepted') = 3
     and (e.type <> 'stipend' or exists (select 1 from public.stipend_agreements a where a.enrollment_id = e.id));
  get diagnostics n_enrol = row_count;

  -- 3. On the 1st: stipend 'expected' rows (unique per enrolment + month, so a re-run adds none).
  if extract(day from t) = 1 then
    n_stipend := public.create_stipend_rows(t);
  end if;

  -- 6. Clean-up: expired invitations; verification-scan IP hashes older than 1 year.
  update public.invitations set revoked_at = now()
   where accepted_at is null and revoked_at is null and expires_at < now();
  get diagnostics n_inv = row_count;
  update public.verification_scans set ip_hash = null
   where ip_hash is not null and at < now() - interval '1 year';
  get diagnostics n_ip = row_count;

  return jsonb_build_object('date', t, 'batches_started', n_batches, 'enrolments_activated', n_enrol,
                            'stipend_rows', n_stipend, 'invitations_expired', n_inv, 'scan_ips_cleared', n_ip);
end $$;

create or replace function public.daily_job() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_service() or public.is_owner()) then raise exception 'not allowed' using errcode = '42501'; end if;
  return public.daily_job_at(public.today_ist());
end $$;

-- ---------- Logged run (cron route) ----------
-- A failing step rolls back all steps of this run (one transaction) but the log row is kept with the error.
create or replace function public.run_daily_cron(p_on date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_on date := coalesce(p_on, public.today_ist()); v_id uuid; v_steps jsonb; v_err text;
begin
  if not (public.is_service() or public.is_owner()) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v_on > public.today_ist() then raise exception 'The run date cannot be in the future'; end if;
  insert into public.cron_runs (ran_on) values (v_on) returning id into v_id;
  begin
    v_steps := public.daily_job_at(v_on);
  exception when others then
    v_err := sqlerrm;
  end;
  update public.cron_runs
     set finished_at = clock_timestamp(), ok = v_err is null, steps = coalesce(v_steps, '{}'::jsonb), error = v_err
   where id = v_id;
  return jsonb_build_object('run_id', v_id, 'ok', v_err is null, 'steps', coalesce(v_steps, '{}'::jsonb), 'error', v_err);
end $$;

revoke execute on function public.valid_email_list(text[]), public.daily_job_at(date), public.run_daily_cron(date)
  from public, anon;
grant execute on function public.valid_email_list(text[]), public.daily_job_at(date), public.run_daily_cron(date)
  to authenticated, service_role;
-- digest reads (service client in the cron route); Supabase grants these by default, stated here for clarity
grant select on public.v_attention, public.org_settings, public.profiles to service_role;
