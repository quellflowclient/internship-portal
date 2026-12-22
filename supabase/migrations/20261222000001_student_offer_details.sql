-- Details used by offers; existing student RLS applies.
alter table public.students add column if not exists college_enrollment_number text, add column if not exists residential_address text;

-- A mentor is a signatory profile, assignable to a batch. Existing RLS protects both tables.
alter table public.signatories add column if not exists is_mentor boolean not null default false;
alter table public.batches add column if not exists mentor_signatory_id uuid references public.signatories(id);
