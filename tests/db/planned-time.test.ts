import { describe, expect, it } from "vitest";
import { createDb } from "./harness";
describe("batch planned daily time", () => {
 it("allows an explicit working-day duration and rejects invalid minutes", async () => {
  const db = await createDb();
  const plan=(await db.query<{id:string}>("select id from public.course_plans limit 1")).rows[0].id;
  const b=(await db.query<{id:string}>("insert into public.batches(code,course_plan_id,start_date,end_date,planned_daily_minutes) values ('TEST-HOURS',$1,'2027-01-01','2027-01-31',330) returning id",[plan])).rows[0].id;
  const v=(await db.query<{planned_daily_minutes:number}>("select planned_daily_minutes from public.batches where id=$1",[b])).rows[0];
  expect(v.planned_daily_minutes).toBe(330);
  await expect(db.query("update public.batches set planned_daily_minutes=1441 where id=$1",[b])).rejects.toThrow();
 });
});
