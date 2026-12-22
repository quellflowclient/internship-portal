alter table public.batches add column planned_daily_minutes integer check (planned_daily_minutes is null or planned_daily_minutes between 1 and 1440);
comment on column public.batches.planned_daily_minutes is 'Planned working minutes per scheduled class day, including all internship activities.';
