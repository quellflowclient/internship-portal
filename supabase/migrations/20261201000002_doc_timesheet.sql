-- docs/22 §12.4: the timesheet export is issued as document type `timesheet` (QF-TMS).
-- Kept in its own migration: a new enum value can only be used after this commits.
alter type public.doc_type add value if not exists 'timesheet';
