-- Practice quizzes belong to a batch, independent of timesheets and formal grades.
create table public.practice_quizzes (
 id uuid primary key default gen_random_uuid(), batch_id uuid not null references public.batches(id),
 plan_item_id uuid references public.batch_plan_items(id), planned_day date not null, title text not null check (char_length(btrim(title)) between 1 and 160),
 published_at timestamptz, created_by uuid references public.profiles(id), created_at timestamptz not null default now()
);
create table public.practice_quiz_questions (
 id uuid primary key default gen_random_uuid(), quiz_id uuid not null references public.practice_quizzes(id),
 position int not null check (position>0), question text not null check (char_length(btrim(question)) between 1 and 1000),
 explanation text check (explanation is null or char_length(explanation)<=2000), unique(quiz_id,position)
);
create table public.practice_quiz_options (
 id uuid primary key default gen_random_uuid(), question_id uuid not null references public.practice_quiz_questions(id),
 position int not null check(position>0), label text not null check(char_length(btrim(label)) between 1 and 500),
 is_correct boolean not null default false, unique(question_id,position)
);
create unique index one_correct_practice_option on public.practice_quiz_options(question_id) where is_correct;
create table public.practice_quiz_checks (
 enrollment_id uuid not null references public.enrollments(id), question_id uuid not null references public.practice_quiz_questions(id),
 last_checked_at timestamptz not null default now(), primary key(enrollment_id,question_id)
);
-- Access is through narrowly checked RPCs, never direct tables or answer keys.
alter table public.practice_quizzes enable row level security;
alter table public.practice_quiz_questions enable row level security;
alter table public.practice_quiz_options enable row level security;
alter table public.practice_quiz_checks enable row level security;
revoke all on public.practice_quizzes,public.practice_quiz_questions,public.practice_quiz_options,public.practice_quiz_checks from public,anon,authenticated;
grant all on public.practice_quizzes,public.practice_quiz_questions,public.practice_quiz_options,public.practice_quiz_checks to service_role;

create function public.student_practice_quizzes(p_enrollment uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare b uuid;
begin
 select batch_id into b from public.enrollments where id=p_enrollment and student_id=public.my_student_id() and status in ('assigned','active','completed','not_completed');
 if b is null then raise exception 'not allowed' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'planned_day',q.planned_day,'published_at',q.published_at,
   'question_count',(select count(*) from public.practice_quiz_questions x where x.quiz_id=q.id),
   'checked_count',(select count(*) from public.practice_quiz_checks c join public.practice_quiz_questions x on x.id=c.question_id where c.enrollment_id=p_enrollment and x.quiz_id=q.id)) order by q.planned_day desc,q.created_at desc)
   from public.practice_quizzes q where q.batch_id=b and q.published_at is not null and q.published_at<=now()),'[]'::jsonb);
end $$;
create function public.student_practice_quiz(p_enrollment uuid,p_quiz uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare result jsonb;
begin
 if not exists(select 1 from public.enrollments e join public.practice_quizzes q on q.batch_id=e.batch_id
  where e.id=p_enrollment and e.student_id=public.my_student_id() and e.status in ('assigned','active','completed','not_completed')
    and q.id=p_quiz and q.published_at is not null and q.published_at<=now()) then raise exception 'not allowed' using errcode='42501'; end if;
 select jsonb_build_object('title',q.title,'planned_day',q.planned_day,'questions',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'question',x.question,
  'checked',exists(select 1 from public.practice_quiz_checks c where c.enrollment_id=p_enrollment and c.question_id=x.id),
  'options',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'label',o.label) order by o.position) from public.practice_quiz_options o where o.question_id=x.id),'[]'::jsonb)) order by x.position)
 from public.practice_quiz_questions x where x.quiz_id=q.id),'[]'::jsonb)) into result from public.practice_quizzes q where q.id=p_quiz;
 return result;
end $$;
create function public.check_practice_answer(p_enrollment uuid,p_question uuid,p_option uuid) returns jsonb
language plpgsql volatile security definer set search_path=public as $$
declare is_right boolean; explanation_text text;
begin
 select o.is_correct,x.explanation into is_right,explanation_text from public.practice_quiz_options o
 join public.practice_quiz_questions x on x.id=o.question_id join public.practice_quizzes q on q.id=x.quiz_id
 join public.enrollments e on e.batch_id=q.batch_id
 where e.id=p_enrollment and e.student_id=public.my_student_id() and e.status in ('assigned','active','completed','not_completed')
 and q.published_at is not null and q.published_at<=now() and x.id=p_question and o.id=p_option;
 if not found then raise exception 'not allowed' using errcode='42501'; end if;
 insert into public.practice_quiz_checks(enrollment_id,question_id) values(p_enrollment,p_question)
 on conflict(enrollment_id,question_id) do update set last_checked_at=now();
 return jsonb_build_object('correct',is_right,'explanation',explanation_text);
end $$;
revoke all on function public.student_practice_quizzes(uuid),public.student_practice_quiz(uuid,uuid),public.check_practice_answer(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.student_practice_quizzes(uuid),public.student_practice_quiz(uuid,uuid),public.check_practice_answer(uuid,uuid,uuid) to authenticated;
-- Admin/assigned mentor creates one draft atomically; all questions are common to the batch.
create function public.create_practice_quiz(p_batch uuid,p_day date,p_title text,p_questions jsonb,p_plan_item uuid default null) returns uuid
language plpgsql volatile security definer set search_path=public as $$
declare b public.batches; qid uuid; x jsonb; o jsonb; qnum int:=0; onum int; qid2 uuid; correct_count int;
begin
 if not public.is_admin() then raise exception 'not allowed' using errcode='42501'; end if;
 select * into b from public.batches where id=p_batch;
 if not found or b.status in ('cancelled','completed') then raise exception 'Batch is unavailable'; end if;
 if p_day is null or p_day<b.start_date or p_day>b.end_date then raise exception 'Choose a date inside the batch'; end if;
 if p_plan_item is not null and not exists(select 1 from public.batch_plan_items i join public.batch_plans bp on bp.id=i.batch_plan_id where i.id=p_plan_item and bp.batch_id=p_batch and i.deleted_at is null) then raise exception 'Roadmap item is not in this batch'; end if;
 if p_questions is null or jsonb_typeof(p_questions)<>'array' or jsonb_array_length(p_questions)<1 or jsonb_array_length(p_questions)>30 then raise exception 'Add 1 to 30 questions'; end if;
 insert into public.practice_quizzes(batch_id,planned_day,title,created_by,plan_item_id) values(p_batch,p_day,btrim(p_title),auth.uid(),p_plan_item) returning id into qid;
 for x in select value from jsonb_array_elements(p_questions) loop
   qnum:=qnum+1;
   if jsonb_typeof(x)<>'object' or jsonb_typeof(x->'options')<>'array' or jsonb_array_length(x->'options')<2 or jsonb_array_length(x->'options')>8 then raise exception 'Each question needs 2 to 8 options'; end if;
   insert into public.practice_quiz_questions(quiz_id,position,question,explanation) values(qid,qnum,btrim(x->>'question'),nullif(btrim(x->>'explanation'),'')) returning id into qid2;
   onum:=0; correct_count:=0;
   for o in select value from jsonb_array_elements(x->'options') loop
     onum:=onum+1;
     if jsonb_typeof(o)<>'object' or jsonb_typeof(o->'correct')<>'boolean' then raise exception 'Each option needs a label and a true/false answer'; end if;
     if (o->>'correct')::boolean then correct_count:=correct_count+1; end if;
     insert into public.practice_quiz_options(question_id,position,label,is_correct) values(qid2,onum,btrim(o->>'label'),(o->>'correct')::boolean);
   end loop;
   if correct_count<>1 then raise exception 'Each question needs exactly one correct option'; end if;
 end loop;
 return qid;
end $$;
create function public.publish_practice_quiz(p_quiz uuid) returns void
language plpgsql volatile security definer set search_path=public as $$
declare b uuid;
begin
 select batch_id into b from public.practice_quizzes where id=p_quiz for update;
 if b is null or not public.is_admin() then raise exception 'not allowed' using errcode='42501'; end if;
 if not exists(select 1 from public.practice_quiz_questions where quiz_id=p_quiz) then raise exception 'Add a question first'; end if;
 update public.practice_quizzes set published_at=coalesce(published_at, (planned_day::timestamp + interval '19 hours') at time zone 'Asia/Kolkata') where id=p_quiz;
end $$;
revoke all on function public.create_practice_quiz(uuid,date,text,jsonb,uuid),public.publish_practice_quiz(uuid) from public,anon,authenticated;
grant execute on function public.create_practice_quiz(uuid,date,text,jsonb,uuid),public.publish_practice_quiz(uuid) to authenticated;


create unique index practice_quizzes_one_per_day on public.practice_quizzes(batch_id,planned_day);
create function public.admin_practice_quizzes(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
begin
 if not public.is_admin() then raise exception 'not allowed' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'planned_day',q.planned_day,'published_at',q.published_at,
   'question_count',(select count(*) from public.practice_quiz_questions x where x.quiz_id=q.id)) order by q.planned_day)
   from public.practice_quizzes q where q.batch_id=p_batch),'[]'::jsonb);
end $$;
revoke all on function public.admin_practice_quizzes(uuid) from public,anon,authenticated;
grant execute on function public.admin_practice_quizzes(uuid) to authenticated;

-- Import all days in one transaction, so a bad or duplicate day cannot leave a partial bank.
create function public.import_practice_bank(p_batch uuid,p_days jsonb) returns integer
language plpgsql volatile security definer set search_path=public as $$
declare entry jsonb; quiz_id uuid; n integer:=0;
begin
 if not public.is_admin() then raise exception 'not allowed' using errcode='42501'; end if;
 if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 366 then raise exception 'Provide 1 to 366 quiz days'; end if;
 for entry in select value from jsonb_array_elements(p_days) loop
  quiz_id:=public.create_practice_quiz(p_batch,(entry->>'date')::date,entry->>'title',entry->'questions');
  perform public.publish_practice_quiz(quiz_id);
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.import_practice_bank(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.import_practice_bank(uuid,jsonb) to authenticated;
