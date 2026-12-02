-- Course plans of 45 days (owner, 2 Dec): the standard is now 45 and 90 days (4 hours a class day, Mon–Sat,
-- at least 120 hours). 30 and 60 stay valid for old records.
--   course_plans.duration_days: 30, 45, 60 or 90.
--   add_tech_stack(): a new course gets 45- and 90-day plans (was 30/60/90). The WHOLE function from 0013.
alter table public.course_plans drop constraint if exists course_plans_duration_days_check;
alter table public.course_plans add constraint course_plans_duration_days_check check (duration_days in (30, 45, 60, 90));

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
  select c_id, d, 0, p_use from unnest(array[45, 90]) as d;
  return c_id;
end $$;
