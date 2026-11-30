/**
 * Daily instructions, EOD reports and KPIs (docs/22 §1–§4, §9 D1/D2/D5).
 * Migration 20261128000011_daily_eod.sql. Each rule has an allowed and a denied case.
 *
 * The batch runs every day of the week (no holidays), started 9 days ago, so plan item seq N is due on today - 10 + N
 * and every day is a class day: the numbers below do not depend on the weekday the tests run on.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};
const item: Record<number, string> = {};

type Row = Record<string, unknown>;
type Today = {
  date: string;
  editable: boolean;
  entries: { id: string; title: string; instructions: string | null }[];
  overdue: { id: string; title: string }[];
  next: { id: string; title: string }[];
  tasks: { id: string; title: string }[];
  report: { id: string; summary: string; items: { plan_item_id: string | null }[] } | null;
};

async function as<T = Row>(user: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async () => (await db.query<T>(sql, params)).rows);
}
async function su<T = Row>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0];
}
async function fails(user: string | null, sql: string, params: unknown[], re: RegExp) {
  await expect(as(user, sql, params)).rejects.toThrow(re);
}
const val = async <T>(user: string | null, sql: string, params: unknown[] = []) =>
  Object.values((await as<Row>(user, sql, params))[0] ?? {})[0] as T;

const SUMMARY = "Learned triggers and conditions, built two flows.";
const today = (user: string, enrollment: string) => val<Today | null>(user, "select public.get_my_today($1)", [enrollment]);
const stats = async (enrollment: string) =>
  (await as<Row>(
    u.owner,
    `select eod_due, eod_submitted, eod_pct, eod_streak, items_ahead, items_on_plan, items_late, items_extra, items_behind,
            avg_hours::text, eligible from public.v_enrollment_stats where enrollment_id = $1`,
    [enrollment],
  ))[0];
/** Superuser insert (no signed-in user, so the guard lets past dates and submitted_at through). */
const pastReport = (enrollment: string, daysAgo: number, hours: number | null = null) =>
  su<{ id: string }>(
    `insert into public.daily_reports (enrollment_id, report_date, summary, hours, submitted_at)
     values ($1, public.today_ist() - $2::int, $3, $4, now() - make_interval(days => $2::int)) returning id`,
    [enrollment, daysAgo, SUMMARY, hours],
  );

beforeAll(async () => {
  db = await createDb();
  await db.query("update public.org_settings set holidays = '[]'::jsonb where id = 1");
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");

  const plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  id.batch = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 9, 20, '6 pm', '[1,2,3,4,5,6,7]'::jsonb)", [plan]);
  id.other = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 9, 20, '6 pm', '[1,2,3,4,5,6,7]'::jsonb)", [plan]);

  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  id.sC = await mk("Kiran Rao", "sc@qf.test");
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "sb@qf.test", "Aman Patel");
  u.sC = await createUser(db, "sc@qf.test", "Kiran Rao");
  id.eA = await val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [id.sA, id.batch]);
  id.eB = await val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [id.sB, id.batch]);
  id.eC = await val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [id.sC, id.batch]);
  await db.query("update public.enrollments set status = 'active' where id = any($1)", [[id.eA, id.eB]]);

  for (const r of (
    await db.query<{ id: string; seq: number }>(
      "select i.id, i.seq from public.batch_plan_items i join public.batch_plans p on p.id = i.batch_plan_id where p.batch_id = $1",
      [id.batch],
    )
  ).rows)
    item[r.seq] = r.id;
  id.otherItem = (await su<{ id: string }>(
    "select i.id from public.batch_plan_items i join public.batch_plans p on p.id = i.batch_plan_id where p.batch_id = $1 limit 1",
    [id.other],
  )).id;
  await as(u.owner, "select public.publish_plan($1, 'v1')", [id.batch]);

  const entry = async (planItem: string | null, daysAgo: number, title: string, published: boolean, instructions: string | null = null) =>
    val<string>(
      u.owner,
      `insert into public.track_entries (batch_id, plan_item_id, held_on, kind, title, instructions, published_at)
       values ($1, $2, public.today_ist() - $3::int, 'session', $4, $5, case when $6 then now() end) returning id`,
      [id.batch, planItem, daysAgo, title, instructions, published],
    );
  id.t1 = await entry(item[1], 9, "Kick-off", true); // on plan
  id.t2 = await entry(item[2], 6, "Triggers", true); // 2 days late
  id.t4draft = await entry(item[4], 6, "Quiz draft", false); // draft: no evidence
  id.tExtra = await entry(null, 3, "Guest talk", true); // extra
  id.t10 = await entry(item[10], 0, "HTTP and JSON", true, "Watch the recording, then build the webhook demo."); // today, on plan
  id.tDraftToday = await entry(null, 0, "Hidden draft", false, "Secret");

  // Project: A and B are builders; A has one open and one done task, B has one open task.
  id.project = await val<string>(u.owner, "insert into public.projects (name, kind, status) values ('Lead router', 'internal', 'active') returning id");
  await db.query("insert into public.project_members (project_id, student_id) values ($1, $2), ($1, $3)", [id.project, id.sA, id.sB]);
  const task = async (title: string, student: string, status = "todo") =>
    (await su<{ id: string }>(
      "insert into public.project_tasks (project_id, title, assignee_student_id, status) values ($1, $2, $3, $4) returning id",
      [id.project, title, student, status],
    )).id;
  id.taskA = await task("Login page", id.sA);
  id.taskAdone = await task("Repo setup", id.sA, "done");
  id.taskB = await task("Database schema", id.sB);

  // A's history: days 9–5 and 2–1 ago (7 of the 9 past class days). Yesterday's report ticks item 12 (ahead) and taskA.
  for (const d of [9, 8, 7, 6, 5, 2]) await pastReport(id.eA, d, d === 2 ? 4 : 2);
  id.rA1 = (await pastReport(id.eA, 1, 3)).id;
  await db.query(
    "insert into public.daily_report_items (report_id, plan_item_id, progress) values ($1, $2, 'done'), ($1, $3, 'partial')",
    [id.rA1, item[12], item[13]],
  );
  await db.query("insert into public.daily_report_items (report_id, project_task_id) values ($1, $2)", [id.rA1, id.taskA]);
  id.rA2 = (await su<{ id: string }>("select id from public.daily_reports where enrollment_id = $1 and report_date = public.today_ist() - 2", [id.eA])).id;
});

describe("daily entries", () => {
  it("hides draft and deleted entries from students", async () => {
    const seen = (await as<{ id: string }>(u.sA, "select id from public.track_entries")).map((r) => r.id);
    expect(seen).toEqual(expect.arrayContaining([id.t1, id.t2, id.tExtra, id.t10]));
    expect(seen).not.toContain(id.t4draft);
    expect(seen).not.toContain(id.tDraftToday);
    expect((await as(u.owner, "select id from public.track_entries where batch_id = $1", [id.batch])).length).toBe(6);

    await as(u.owner, "update public.track_entries set deleted_at = now() where id = $1", [id.tExtra]);
    expect((await as(u.sA, "select id from public.track_entries where id = $1", [id.tExtra])).length).toBe(0);
    await as(u.owner, "update public.track_entries set deleted_at = null where id = $1", [id.tExtra]);
  });
});

describe("get_my_today", () => {
  it("returns today's published entries, overdue and next plan items, open tasks", async () => {
    const t = await today(u.sA, id.eA);
    expect(t?.editable).toBe(true);
    expect(t?.entries.map((e) => e.id)).toEqual([id.t10]);
    expect(t?.entries[0].instructions).toMatch(/webhook/);
    const overdue = t!.overdue.map((i) => i.id);
    expect(overdue).toEqual([3, 4, 5, 6, 7, 8, 9].map((n) => item[n]));
    expect(t?.next.map((i) => i.id)).toEqual([item[11], item[13], item[14]]); // 12 is ticked done already
    expect(t?.tasks.map((x) => x.id)).toEqual([id.taskA]);
    expect(t?.report).toBeNull();
  });

  it("returns null for another student's enrolment and is not callable by anon", async () => {
    expect(await today(u.sB, id.eA)).toBeNull();
    expect(await today(u.owner, id.eA)).toBeNull();
    await expect(as(null, "select public.get_my_today($1)", [id.eA])).rejects.toThrow(/permission denied/);
  });
});

describe("EOD reports: writing", () => {
  it("lets a student send today's report for their active enrolment, with ticks", async () => {
    id.rToday = await val<string>(
      u.sA,
      "insert into public.daily_reports (enrollment_id, report_date, summary, hours, links) values ($1, public.today_ist(), $2, 2.5, '[{\"label\":\"GitHub\",\"url\":\"https://github.com/riya/x\"}]') returning id",
      [id.eA, SUMMARY],
    );
    await as(u.sA, "insert into public.daily_report_items (report_id, track_entry_id) values ($1, $2)", [id.rToday, id.t10]);
    await as(u.sA, "insert into public.daily_report_items (report_id, plan_item_id, progress) values ($1, $2, 'partial')", [id.rToday, item[3]]);
    const t = await today(u.sA, id.eA);
    expect(t?.report?.id).toBe(id.rToday);
    expect(t?.report?.items.length).toBe(2);

    await as(u.sA, "update public.daily_reports set summary = $2 where id = $1", [id.rToday, `${SUMMARY} Edited.`]);
    await as(u.sA, "delete from public.daily_report_items where report_id = $1 and plan_item_id is not null", [id.rToday]);
    expect((await as(u.sA, "select id from public.daily_report_items where report_id = $1", [id.rToday])).length).toBe(1);
  });

  it("checks summary length and hours", async () => {
    await fails(u.sA, "update public.daily_reports set summary = 'too short' where id = $1", [id.rToday], /check constraint/);
    await fails(u.sA, "update public.daily_reports set hours = 2.3 where id = $1", [id.rToday], /check constraint/);
    await fails(u.sA, "update public.daily_reports set hours = 17 where id = $1", [id.rToday], /check constraint|out of range/);
  });

  it("refuses future dates; earlier days stay editable (timesheet, docs/22 §12.1)", async () => {
    await fails(u.sA, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist() + 1, $2)", [id.eA, SUMMARY], /future/);
    await as(u.sA, "update public.daily_reports set blockers = 'None' where id = $1", [id.rA2]);
    const tick = await val<string>(u.sA, "insert into public.daily_report_items (report_id, plan_item_id, progress) values ($1, $2, 'partial') returning id", [id.rA2, item[5]]);
    await as(u.sA, "delete from public.daily_report_items where id = $1", [tick]);
  });

  it("closes the timesheet after the batch's timesheet_open_until", async () => {
    await db.query("update public.batches set timesheet_open_until = public.today_ist() - 1 where id = $1", [id.batch]);
    await fails(u.sA, "update public.daily_reports set blockers = 'Late' where id = $1", [id.rA1], /closed/);
    await db.query("update public.batches set timesheet_open_until = null where id = $1", [id.batch]);
    await as(u.sA, "update public.daily_reports set blockers = 'None' where id = $1", [id.rA1]);
  });

  it("refuses an enrolment that is not active", async () => {
    await fails(u.sC, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist(), $2)", [id.eC, SUMMARY], /active/);
  });

  it("needs exactly one reference per item, from the student's own batch and tasks", async () => {
    const ins = "insert into public.daily_report_items (report_id, plan_item_id, track_entry_id, project_task_id) values ($1, $2, $3, $4)";
    await fails(u.sA, ins, [id.rToday, item[5], id.t1, null], /one_ref/);
    await fails(u.sA, ins, [id.rToday, null, null, null], /one_ref/);
    await fails(u.sA, ins, [id.rToday, null, null, id.taskB], /not assigned to you/);
    await fails(u.sA, ins, [id.rToday, null, id.tDraftToday, null], /not in your batch/);
    await fails(u.sA, ins, [id.rToday, id.otherItem, null, null], /not in your batch/);
    await as(u.sA, ins, [id.rToday, null, null, id.taskA]);
  });
});

describe("EOD reports: RLS", () => {
  it("another student cannot read or write the report", async () => {
    expect(await as(u.sB, "select id from public.daily_reports")).toEqual([]);
    expect(await as(u.sB, "select id from public.daily_report_items")).toEqual([]);
    await fails(u.sB, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist(), $2)", [id.eA, SUMMARY], /row-level security|not allowed/);
    await as(u.sB, "update public.daily_reports set summary = $2 where id = $1", [id.rToday, `${SUMMARY} Hacked.`]);
    expect((await su<{ summary: string }>("select summary from public.daily_reports where id = $1", [id.rToday])).summary).not.toMatch(/Hacked/);
    await fails(u.sB, "insert into public.daily_report_items (report_id, track_entry_id) values ($1, $2)", [id.rToday, id.t1], /row-level security|not allowed/);
    await as(u.sB, "delete from public.daily_report_items where report_id = $1", [id.rToday]);
    expect((await su<{ n: number }>("select count(*)::int as n from public.daily_report_items where report_id = $1", [id.rToday])).n).toBe(2);
    await expect(as(null, "select id from public.daily_reports")).rejects.toThrow(/permission denied/);
  });

  it("students see only their own KPIs and alignment rows", async () => {
    expect(await as(u.sB, "select enrollment_id from public.v_enrollment_stats")).toEqual([{ enrollment_id: id.eB }]);
    const rows = await as<{ enrollment_id: string }>(u.sB, "select distinct enrollment_id from public.v_plan_item_alignment");
    expect(rows).toEqual([{ enrollment_id: id.eB }]);
  });
});

describe("EOD reports: admin review", () => {
  it("an admin adds feedback; reviewer and time are set by the database", async () => {
    await as(u.owner, "update public.daily_reports set feedback = 'Good work', reviewed_at = now() where id = $1", [id.rToday]);
    const r = await su<Row>("select feedback, reviewed_by, reviewed_at is not null as reviewed from public.daily_reports where id = $1", [id.rToday]);
    expect(r).toEqual({ feedback: "Good work", reviewed_by: u.owner, reviewed: true });
    // Feedback works on a frozen report too.
    await as(u.owner, "update public.daily_reports set feedback = 'Keep going', reviewed_at = now() where id = $1", [id.rA2]);
  });

  it("an admin cannot write the report itself", async () => {
    await fails(u.owner, "update public.daily_reports set summary = $2 where id = $1", [id.rToday, `${SUMMARY} By admin.`], /only add feedback/);
    await fails(u.owner, "update public.daily_reports set hours = 1 where id = $1", [id.rToday], /only add feedback/);
    await fails(u.owner, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist(), $2)", [id.eB, SUMMARY], /row-level security|Only the student/);
    await fails(u.owner, "insert into public.daily_report_items (report_id, plan_item_id) values ($1, $2)", [id.rToday, item[5]], /row-level security|Only the student/);
  });

  it("a student cannot set feedback but keeps it when editing", async () => {
    await fails(u.sA, "update public.daily_reports set feedback = 'Self praise' where id = $1", [id.rToday], /only the summary/);
    await as(u.sA, "update public.daily_reports set hours = 3 where id = $1", [id.rToday]);
    expect((await su<{ feedback: string }>("select feedback from public.daily_reports where id = $1", [id.rToday])).feedback).toBe("Good work");
  });
});

describe("KPIs and alignment", () => {
  it("labels plan items ahead, on plan, late, behind and extra", async () => {
    const rows = await as<{ plan_item_id: string | null; label: string }>(
      u.owner,
      "select plan_item_id, label from public.v_plan_item_alignment where enrollment_id = $1",
      [id.eA],
    );
    const label = (seq: number) => rows.find((r) => r.plan_item_id === item[seq])?.label;
    expect(label(1)).toBe("on_plan");
    expect(label(2)).toBe("late");
    expect(label(3)).toBe("behind"); // only a partial tick
    expect(label(4)).toBe("behind"); // only a draft entry
    expect(label(10)).toBe("on_plan");
    expect(label(11)).toBe("planned");
    expect(label(12)).toBe("ahead");
    expect(rows.filter((r) => r.label === "extra").length).toBe(2); // guest talk + project task
  });

  it("computes the EOD numbers per enrolment", async () => {
    // A: 9 past class days, 7 reported; today reported as well → 8 of 10, streak 3 (today, 1 and 2 days ago).
    expect(await stats(id.eA)).toMatchObject({
      eod_due: 10, eod_submitted: 8, eod_pct: 80, eod_streak: 3,
      items_ahead: 1, items_on_plan: 2, items_late: 1, items_extra: 2, items_behind: 7,
    });
    // hours 2,2,2,2,2,4,3 and 3 today → 20 / 8 = 2.5
    expect((await stats(id.eA)).avg_hours).toBe("2.5");
    expect(await stats(id.eB)).toMatchObject({
      eod_due: 9, eod_submitted: 0, eod_pct: 0, eod_streak: 0,
      items_ahead: 0, items_on_plan: 2, items_late: 1, items_extra: 1, items_behind: 7, avg_hours: null,
    });
  });

  it("needs eod_pct at or above min_eod_pct for eligibility", async () => {
    await db.query("update public.org_settings set min_attendance_pct = 0, min_task_pct = 0, min_eod_pct = 70 where id = 1");
    expect((await stats(id.eA)).eligible).toBe(true);
    expect((await stats(id.eB)).eligible).toBe(false);
    await db.query("update public.org_settings set min_eod_pct = 81 where id = 1");
    expect((await stats(id.eA)).eligible).toBe(false);
    await db.query("update public.org_settings set min_eod_pct = 0 where id = 1");
    expect((await stats(id.eB)).eligible).toBe(true);
    await db.query("update public.org_settings set min_attendance_pct = 75, min_task_pct = 70, min_eod_pct = 70 where id = 1");
  });

  it("has min_eod_pct 70 by default, between 0 and 100", async () => {
    expect((await su<{ min_eod_pct: number }>("select min_eod_pct from public.org_settings where id = 1")).min_eod_pct).toBe(70);
    await expect(db.query("update public.org_settings set min_eod_pct = 101 where id = 1")).rejects.toThrow(/check constraint/);
  });
});
