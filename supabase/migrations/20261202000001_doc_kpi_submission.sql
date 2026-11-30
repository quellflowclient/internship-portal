-- docs/22 §12.5: HTML document designs add two document types: KPI assessment (QF-KPI) and final project submission (QF-PSR).
-- Kept in its own migration: a new enum value can only be used after this commits.
alter type public.doc_type add value if not exists 'kpi_assessment';
alter type public.doc_type add value if not exists 'project_submission';
