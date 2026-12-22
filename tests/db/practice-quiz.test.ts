import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";
let db: PGlite; const ids: Record<string,string> = {};
const as = async <T>(user: string | null, sql: string, params: unknown[] = []) => asUser(db, user, async () => (await db.query<T>(sql, params)).rows);
const value = async <T>(user: string | null, sql: string, params: unknown[] = []) => Object.values((await as<Record<string, unknown>>(user,sql,params))[0])[0] as T;
beforeAll(async () => {
 db=await createDb(); ids.owner=await createUser(db,"owner@quiz.test"); await db.query("select public.bootstrap_owner('owner@quiz.test')");
 ids.plan=(await db.query<{id:string}>("select p.id from public.course_plans p join public.courses c on c.id=p.course_id where c.code='AA' and p.duration_days=30")).rows[0].id;
 ids.batch=await value(ids.owner,"select public.create_batch($1,public.today_ist()-3,6)",[ids.plan]);
 ids.otherBatch=await value(ids.owner,"select public.create_batch($1,public.today_ist()-3,6)",[ids.plan]);
 ids.student=await value(ids.owner,"select public.create_student('One','one@quiz.test','+919876543210','College')");
 ids.other=await value(ids.owner,"select public.create_student('Two','two@quiz.test','+919876543211','College')");
 ids.user=await createUser(db,"one@quiz.test"); ids.otherUser=await createUser(db,"two@quiz.test");
 ids.en=await value(ids.owner,"select public.assign_student($1,$2,'free',null,'Test')",[ids.student,ids.batch]);
 ids.otherEn=await value(ids.owner,"select public.assign_student($1,$2,'free',null,'Test')",[ids.other,ids.otherBatch]);
 const questions=[{question:"What is HTML?", options:[{label:"Markup",correct:true},{label:"Database",correct:false}]}];
 ids.quiz=await value(ids.owner,"select public.create_practice_quiz($1,public.today_ist()-2,'Practice',$2::jsonb)",[ids.batch,JSON.stringify(questions)]);
 await as(ids.owner,"select public.publish_practice_quiz($1)",[ids.quiz]);
});
describe("practice quiz access",()=>{
 it("shows published questions without answer keys to enrolled students",async()=>{
  const quiz=await value<{questions:{id:string;options:{id:string;label:string;correct?:boolean}[]}[]}>(ids.user,"select public.student_practice_quiz($1,$2)",[ids.en,ids.quiz]);
  expect(quiz.questions).toHaveLength(1); expect(quiz.questions[0].options).toHaveLength(2);
  expect(JSON.stringify(quiz)).not.toContain("correct");
  ids.question=quiz.questions[0].id; ids.option=quiz.questions[0].options[0].id;
 });
 it("lets students check an answer without storing marks",async()=>{
  const result=await value<{correct:boolean}>(ids.user,"select public.check_practice_answer($1,$2,$3)",[ids.en,ids.question,ids.option]);
  expect(result.correct).toBe(true);
 });
 it("denies other batches and direct answer-key access",async()=>{
  await expect(as(ids.otherUser,"select public.student_practice_quiz($1,$2)",[ids.otherEn,ids.quiz])).rejects.toThrow();
  await expect(as(ids.user,"select * from public.practice_quiz_options")).rejects.toThrow();
  await expect(as(ids.user,"select public.publish_practice_quiz($1)",[ids.quiz])).rejects.toThrow();
 });
 it("imports atomically and schedules future practice without exposing it early", async () => {
  const questions=[{question:"Ready?",options:[{label:"Yes",correct:true},{label:"No",correct:false}]}];
  const days=[{date:(await db.query<{d:string}>("select (public.today_ist()+2)::text as d")).rows[0].d,title:"Future",questions}];
  expect(await value(ids.owner,"select public.import_practice_bank($1,$2::jsonb)",[ids.batch,JSON.stringify(days)])).toBe(1);
  const list=await value<{title:string}[]>(ids.user,"select public.student_practice_quizzes($1)",[ids.en]);
  expect(list.some((q)=>q.title==="Future")).toBe(false);
  await expect(as(ids.owner,"select public.import_practice_bank($1,$2::jsonb)",[ids.batch,JSON.stringify(days)])).rejects.toThrow();
 });
});
