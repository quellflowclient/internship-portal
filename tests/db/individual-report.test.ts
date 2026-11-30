/**
 * Individual starts and the working report (docs/22 §11.2, §11.3).
 * Migration 20261130000003_individual_report.sql: batches.kind, create_batch(p_kind), start_individual(),
 * get_work_report(). Each rule has an allowed and a denied case.
 *
 * Batches run every day of the week (no holidays) and start 9 days ago, so the 9 days before today are class days
 * and plan item seq N falls on today - 10 + N, whatever weekday the tests run on.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};

type Row = Record<string, unknown>;
type Day = { date: string; source: "eod" | "plan"; summary: string | null; items: { title: string; kind: string }[]; hours: number | null };
type Report = {
  header: Record<string, unknown>;
  kpis: Record<string, unknown>;
  days: Day[];
  totals: { days_eod: number; days_plan: number; days_total: number };
  generated: { by: string | null; filled_from_plan: boolean; reason: string | null };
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
const ALL_DAYS = "'[1,2,3,4,5,6,7]'::jsonb";
const report = (user: string, enrollment: string, fill = false, reason: string | null = null) =>
  val<Report>(user, "select public.get_work_report($1, $2, $3)", [enrollment, fill, reason]);
/** Superuser insert (no signed-in user, so the guard lets past dates through). */
const pastReport = (enrollment: string, daysAgo: number, hours: number | null = 2) =>
  su<{ id: string }>(
    `insert into public.daily_reports (enrollment_id, report_date, summary, hours, submitted_at)
     values ($1, public.today_ist() - $2::int, $3, $4, now() - make_interval(days => $2::int)) returning id`,
    [enrollment, daysAgo, SUMMARY, hours],
  );

beforeAll(async () => {
  db = await createDb();
  await db.query("update public.org_settings set holidays = '[]'::jsonb, min_eod_pct = 70 where id = 1");
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");

  id.plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  id.program = (await su<{ id: string }>("select id from public.programs where code = 'basic'")).id;

  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  for (const [k, name] of [["sA", "Riya Shah"], ["sB", "Aman Patel"], ["s3", "Kiran Rao"], ["s4", "Meera Iyer"], ["s5", "Dev Joshi"], ["s6", "Neha Kumar"]]) {
    id[k] = await mk(name, `${k.toLowerCase()}@qf.test`);
  }
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "sb@qf.test", "Aman Patel");
});

describe("batch kind and capacity", () => {
  it("keeps existing create_batch callers on group batches with the usual code", async () => {
    const b = await val<string>(u.owner, `select public.create_batch($1, public.today_ist() + 7, 20, '6 pm', ${ALL_DAYS})`, [id.plan]);
    const row = await su<{ kind: string; code: string }>("select kind, code from public.batches where id = $1", [b]);
    expect(row.kind).toBe("group");
    expect(row.code).toMatch(/^AA30-\d{4}-\d+$/);
  });

  it("gives individual batches an -S code and 1 to 5 seats", async () => {
    const b = await val<string>(u.owner, `select public.create_batch($1, public.today_ist() + 7, 3, null, ${ALL_DAYS}, 'individual')`, [id.plan]);
    const row = await su<{ kind: string; code: string; capacity: number }>("select kind, code, capacity from public.batches where id = $1", [b]);
    expect(row).toMatchObject({ kind: "individual", capacity: 3 });
    expect(row.code).toMatch(/^AA30-\d{4}-S\d+$/);

    await fails(u.owner, `select public.create_batch($1, public.today_ist(), 6, null, ${ALL_DAYS}, 'individual')`, [id.plan], /1 to 5 seats/);
    await fails(u.owner, `select public.create_batch($1, public.today_ist(), 2, null, ${ALL_DAYS}, 'solo')`, [id.plan], /group or individual/);
    await fails(u.owner, "update public.batches set capacity = 6 where id = $1", [b], /batches_individual_capacity/);
    await as(u.owner, "update public.batches set capacity = 5 where id = $1", [b]);
  });
});

describe("start_individual", () => {
  it("creates the individual batch and assigns the student in one step", async () => {
    const res = await val<{ batch_id: string; batch_code: string; enrollment_id: string }>(
      u.owner,
      `select public.start_individual($1, $2, public.today_ist() - 9, 'paid', p_program => $3, p_schedule => ${ALL_DAYS})`,
      [id.sA, id.plan, id.program],
    );
    id.batch = res.batch_id;
    id.eA = res.enrollment_id;
    expect(res.batch_code).toMatch(/-S\d+$/);
    const b = await su<{ kind: string; capacity: number; start_date: string }>(
      "select kind, capacity, (start_date = public.today_ist() - 9) as start_ok from public.batches where id = $1",
      [id.batch],
    );
    expect(b).toMatchObject({ kind: "individual", capacity: 5, start_ok: true });
    const e = await su<{ student_id: string; batch_id: string; program_id: string; type: string }>(
      "select student_id, batch_id, program_id, type from public.enrollments where id = $1",
      [id.eA],
    );
    expect(e).toMatchObject({ student_id: id.sA, batch_id: id.batch, program_id: id.program, type: "paid" });
    const items = await su<{ n: number }>(
      "select count(*)::int as n from public.batch_plan_items i join public.batch_plans p on p.id = i.batch_plan_id where p.batch_id = $1",
      [id.batch],
    );
    expect(items.n).toBeGreaterThan(0);
  });

  it("is admin only and rolls back when the assignment fails", async () => {
    await fails(u.sA, "select public.start_individual($1, $2, public.today_ist(), 'free', p_free_reason => 'x')", [id.sB, id.plan], /not allowed|permission/);
    const before = await su<{ n: number }>("select count(*)::int as n from public.batches where kind = 'individual'");
    await fails(u.owner, "select public.start_individual($1, $2, public.today_ist(), 'paid')", [id.sB, id.plan], /program/i);
    await fails(u.owner, "select public.start_individual($1, $2, public.today_ist(), 'free', p_schedule => '[]'::jsonb)", [id.sB, id.plan], /class day/);
    const after = await su<{ n: number }>("select count(*)::int as n from public.batches where kind = 'individual'");
    expect(after.n).toBe(before.n);
  });

  it("takes up to 4 more students through assign_student, never a 6th", async () => {
    id.eB = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'Scholarship')", [id.sB, id.batch]);
    for (const k of ["s3", "s4", "s5"]) {
      await val<string>(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'Scholarship')", [id[k], id.batch]);
    }
    await fails(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'x')", [id.s6, id.batch], /batch is full/);
    await fails(
      u.owner,
      "select public.assign_student($1, $2, 'free', p_free_reason => 'x', p_capacity_reason => 'Owner asked')",
      [id.s6, id.batch],
      /at most 5 students/,
    );
  });
});

describe("working report", () => {
  beforeAll(async () => {
    await db.query("update public.enrollments set status = 'active' where id = any($1)", [[id.eA, id.eB]]);
    // A: 7 of the 9 past class days (missing 4 and 3 days ago). B: 2 of 9.
    for (const d of [9, 8, 7, 6, 5, 2, 1]) await pastReport(id.eA, d);
    for (const d of [9, 8]) await pastReport(id.eB, d);
  });

  it("opens for a student at or above the minimum EOD %, with only their own log", async () => {
    const rep = await report(u.sA, id.eA);
    expect(rep.kpis.eod_pct).toBe(78);
    expect(rep.days.every((d) => d.source === "eod")).toBe(true);
    expect(rep.totals).toEqual({ days_eod: 7, days_plan: 0, days_total: 9 });
    expect(rep.header).toMatchObject({ student: "Riya Shah", program: "Basic Internship", batch_kind: "individual" });
    expect(rep.generated.by).toBeNull();
    expect(JSON.stringify(rep)).not.toMatch(/"fee"|fee_inr|price|amount|stipend|₹/i);
  });

  it("stays closed below the minimum EOD %", async () => {
    await fails(u.sB, "select public.get_work_report($1)", [id.eB], /opens when at least 70% .* You are at 22%/);
  });

  it("never lets a student fill days from the plan", async () => {
    await fails(u.sA, "select public.get_work_report($1, true, 'Need it for college')", [id.eA], /Only the Quellflow team/);
  });

  it("refuses another student's enrolment", async () => {
    await fails(u.sB, "select public.get_work_report($1)", [id.eA], /not allowed/);
    await fails(u.sA, "select public.get_work_report($1)", [id.eB], /not allowed/);
  });

  it("lets an admin read any enrolment without filling (no activity)", async () => {
    const before = await su<{ n: number }>("select count(*)::int as n from public.activities where enrollment_id = $1", [id.eB]);
    const rep = await report(u.owner, id.eB);
    expect(rep.totals).toEqual({ days_eod: 2, days_plan: 0, days_total: 9 });
    expect(rep.generated.by).toBe("Owner");
    const after = await su<{ n: number }>("select count(*)::int as n from public.activities where enrollment_id = $1", [id.eB]);
    expect(after.n).toBe(before.n);
  });

  it("needs a reason to fill from the plan, labels those days 'plan' and logs who and why", async () => {
    await fails(u.owner, "select public.get_work_report($1, true)", [id.eA], /reason/);
    await fails(u.owner, "select public.get_work_report($1, true, '   ')", [id.eA], /reason/);

    const rep = await report(u.owner, id.eA, true, "College needs a full log");
    const plan = rep.days.filter((d) => d.source === "plan");
    const dates = (await su<{ a: string; b: string }>("select (public.today_ist() - 4)::text as a, (public.today_ist() - 3)::text as b")) as {
      a: string;
      b: string;
    };
    expect(plan.map((d) => d.date)).toEqual([dates.a, dates.b]);
    expect(plan.every((d) => d.summary === null && d.hours === null && d.items.length > 0)).toBe(true);
    expect(rep.totals).toEqual({ days_eod: 7, days_plan: 2, days_total: 9 });
    expect(rep.generated).toMatchObject({ filled_from_plan: true, reason: "College needs a full log" });

    const act = await su<{ summary: string; outcome: string; created_by: string; n: number }>(
      `select summary, outcome, created_by, count(*) over ()::int as n from public.activities
        where enrollment_id = $1 and summary like 'Working report%'`,
      [id.eA],
    );
    expect(act).toMatchObject({ outcome: "College needs a full log", created_by: u.owner, n: 1 });
    expect(act.summary).toMatch(/2 days from the plan/);

    // Reloading the same report does not log it twice.
    await report(u.owner, id.eA, true, "College needs a full log");
    const again = await su<{ n: number }>("select count(*)::int as n from public.activities where enrollment_id = $1 and summary like 'Working report%'", [id.eA]);
    expect(again.n).toBe(1);
  });
});
