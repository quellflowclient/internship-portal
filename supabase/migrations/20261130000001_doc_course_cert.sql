-- docs/22 §11.1: course completion certificate (all programs, when the enrolment is completed).
-- Kept in its own migration: a new enum value can only be used after this commits.
alter type public.doc_type add value if not exists 'course_certificate';
