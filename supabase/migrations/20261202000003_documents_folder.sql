-- Documents folder on the office PC (docs/20 §9): where issued PDFs are saved, as
-- <documents_root>\<academic year>\<student code>_<Name>\<number>_<Name>.pdf.
-- Empty = the old place under local_files_root (…\students\<code>_<Name>\03_documents\).
-- Only a path that the portal prints and the browser saves into; nothing is uploaded.
alter table public.org_settings
  add column if not exists documents_root text check (documents_root is null or length(documents_root) <= 300);
