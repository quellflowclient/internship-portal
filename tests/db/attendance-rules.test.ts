/**
 * Attendance punch, per-batch rules and the always-editable timesheet (docs/22 §12.1, §12.2).
 * Migration 20261201000001_attendance_rules.sql. Each rule has an allowed and a denied case.
 *
 * The batch runs every day of the week (no holidays) and started 9 days ago, so every day is a class day.
 * The punch window is moved around "now" in IST, so the tests do not depend on the time they run at.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};

type Row = Record<string, unknown>;
type Punch = { mode: string; can_punch: boolean; window: { start: string; end: string }; punched_at: string | null; class_day: boolean; note: string | null };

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
const PUNCH = "insert into public.attendance_punches (enrollment_id, day) values ($1, public.today_ist()) returning id";

/** Window that contains now (IST) or one that does not. */
async function windowOpen(open: boolean) {
  if (open) {
    await db.query("update public.batches set punch_start = '00:00', punch_end = '23:59:59' where id = $1", [id.batch]);
  } else {
    await db.query(
      `update public.batches set (punch_start, punch_end) =
         (select case when public.now_ist_time() < '12:00' then '13:00'::time else '01:00'::time end,
                 case when public.now_ist_time() < '12:00' then '14:00'::time else '02:00'::time end)
       where id = $1`,
      [id.batch],
    );
  }
}
const mode = (m: "punch" | "session" | "off") => db.query("update public.batches set attendance_mode = $2 where id = $1", [id.batch, m]);
const punch = async (user: string, enrollment: string) =>
  (await val<{ punch: Punch } | null>(user, "select public.get_my_today($1)", [enrollment]))?.punch;
const stats = async (enrollment: string) =>
  (await as<Row>(
    u.owner,
    "select marked, present, attendance_pct, attendance_mode, att_min_pct, eod_min_pct, eligible from public.v_enrollment_stats where enrollment_id = $1",
    [enrollment],
  ))[0];

beforeAll(async () => {
  db = await createDb();
  await db.query("update public.org_settings set holidays = '[]'::jsonb where id = 1");
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");

  const plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  id.batch = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 9, 20, '6 pm', '[1,2,3,4,5,6,7]'::jsonb)", [plan]);

  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  id.sC = await mk("Kiran Rao", "sc@qf.test");
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "sb@qf.test", "Aman Patel");
  u.sC = await createUser(db, "sc@qf.test", "Kiran Rao");
  const assign = (student: string) =>
    val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [
      student,
      id.batch,
    ]);
  id.eA = await assign(id.sA);
  id.eB = await assign(id.sB);
  id.eC = await assign(id.sC); // stays "assigned"
  await db.query("update public.enrollments set status = 'active' where id = any($1)", [[id.eA, id.eB]]);
});

describe("batch rules", () => {
  it("new batches default to the punch, 09:00–11:00, no timesheet limit, no overrides", async () => {
    expect(
      await su("select attendance_mode, to_char(punch_start, 'HH24:MI') as s, to_char(punch_end, 'HH24:MI') as e, timesheet_open_until, min_attendance_pct, min_eod_pct from public.batches where id = $1", [
        id.batch,
      ]),
    ).toEqual({ attendance_mode: "punch", s: "09:00", e: "11:00", timesheet_open_until: null, min_attendance_pct: null, min_eod_pct: null });
  });

  it("checks the mode, the window order and the minimums", async () => {
    await fails(u.owner, "update public.batches set attendance_mode = 'daily' where id = $1", [id.batch], /attendance_mode_check/);
    await fails(u.owner, "update public.batches set punch_start = '11:00', punch_end = '09:00' where id = $1", [id.batch], /punch_window_check/);
    await fails(u.owner, "update public.batches set min_eod_pct = 101 where id = $1", [id.batch], /min_eod_pct_check/);
    await as(u.owner, "update public.batches set min_attendance_pct = 60 where id = $1", [id.batch]);
    await as(u.owner, "update public.batches set min_attendance_pct = null where id = $1", [id.batch]);
  });
});

describe("attendance punch: student", () => {
  it("allows an all-day window through the final microsecond of a class day", async () => {
    await db.query("update public.batches set punch_start='00:00', punch_end='24:00' where id=$1", [id.batch]);
    await db.exec("create or replace function public.now_ist_time() returns time language sql stable security definer set search_path=public as $$ select '23:59:59.999999'::time $$");
    try { expect((await su<{reason: string | null}>("select public.punch_block_reason($1) as reason", [id.eA])).reason).toBeNull(); }
    finally { await db.exec("create or replace function public.now_ist_time() returns time language sql stable security definer set search_path=public as $$ select (now() at time zone coalesce((select timezone from public.org_settings where id=1), 'Asia/Kolkata'))::time $$"); }
  });

  it("is refused outside the punch window", async () => {
    await windowOpen(false);
    await fails(u.sA, PUNCH, [id.eA], /Attendance opens/);
    const p = await punch(u.sA, id.eA);
    expect(p).toMatchObject({ mode: "punch", can_punch: false, punched_at: null, class_day: true });
    expect(p?.note).toMatch(/opens/);
  });

  it("is refused when the batch does not use the punch", async () => {
    await windowOpen(true);
    await mode("session");
    await fails(u.sA, PUNCH, [id.eA], /does not use/);
    await mode("off");
    await fails(u.sA, PUNCH, [id.eA], /does not use/);
    expect((await punch(u.sA, id.eA))?.can_punch).toBe(false);
    await mode("punch");
  });

  it("is refused on a day that is not a class day", async () => {
    await db.query("update public.org_settings set holidays = jsonb_build_array(public.today_ist()::text) where id = 1");
    await fails(u.sA, PUNCH, [id.eA], /not a class day/);
    expect((await punch(u.sA, id.eA))?.class_day).toBe(false);
    await db.query("update public.org_settings set holidays = '[]'::jsonb where id = 1");
  });

  it("is refused for another student's or a not-active enrolment, and for another day", async () => {
    await fails(u.sB, PUNCH, [id.eA], /row-level security|not allowed/);
    await fails(u.sC, PUNCH, [id.eC], /active/);
    await fails(u.sA, "insert into public.attendance_punches (enrollment_id, day) values ($1, public.today_ist() - 1)", [id.eA], /only for today/);
  });

  it("works once inside the window, on a class day, for the own active enrolment", async () => {
    expect((await punch(u.sA, id.eA))?.can_punch).toBe(true);
    id.punchA = await val<string>(u.sA, PUNCH, [id.eA]);
    const row = await su<Row>("select source, reason, created_by, day = public.today_ist() as today from public.attendance_punches where id = $1", [id.punchA]);
    expect(row).toEqual({ source: "student", reason: null, created_by: u.sA, today: true });
    const p = await punch(u.sA, id.eA);
    expect(p?.can_punch).toBe(false);
    expect(p?.punched_at).toBeTruthy();
    await fails(u.sA, PUNCH, [id.eA], /already punched/);
  });

  it("cannot be changed or removed by the student", async () => {
    await as(u.sA, "update public.attendance_punches set punched_at = now() - interval '3 hours' where id = $1", [id.punchA]);
    await as(u.sA, "delete from public.attendance_punches where id = $1", [id.punchA]);
    expect((await su<{ n: number }>("select count(*)::int as n from public.attendance_punches where id = $1 and source = 'student'", [id.punchA])).n).toBe(1);
    // Students read only their own punches.
    expect(await as(u.sB, "select id from public.attendance_punches")).toEqual([]);
    expect((await as(u.sA, "select id from public.attendance_punches")).length).toBe(1);
  });
});

describe("attendance punch: admin correction", () => {
  it("needs a reason for every insert, update and delete", async () => {
    await fails(u.owner, "insert into public.attendance_punches (enrollment_id, day, source) values ($1, public.today_ist() - 1, 'admin')", [id.eB], /reason/);
    await fails(u.owner, "update public.attendance_punches set punched_at = now() where id = $1", [id.punchA], /reason/);
    await fails(u.owner, "delete from public.attendance_punches where id = $1", [id.punchA], /reason/);
    await fails(u.owner, "select public.correct_punch($1, public.today_ist() - 1, true, '  ')", [id.eB], /reason/);
    await fails(u.owner, "select public.correct_punch($1, public.today_ist() + 1, true, 'Late punch')", [id.eB], /future/);
    await fails(u.owner, "select public.correct_punch($1, public.today_ist() - 30, true, 'Late punch')", [id.eB], /outside/);
  });

  it("adds a late punch and removes one, both audited with the reason", async () => {
    const pid = await val<string>(u.owner, "select public.correct_punch($1, public.today_ist() - 1, true, 'Late punch, network down', '11:20')", [id.eB]);
    const row = await su<Row>(
      "select source, reason, created_by, to_char(punched_at at time zone 'Asia/Kolkata', 'HH24:MI') as t from public.attendance_punches where id = $1",
      [pid],
    );
    expect(row).toEqual({ source: "admin", reason: "Late punch, network down", created_by: u.owner, t: "11:20" });
    expect((await su<{ n: number }>("select count(*)::int as n from public.audit_log where entity = 'attendance_punches' and entity_id = $1 and action = 'insert'", [pid])).n).toBe(1);

    await as(u.owner, "select public.correct_punch($1, public.today_ist() - 1, false, 'Marked by mistake')", [id.eB]);
    expect((await su<{ n: number }>("select count(*)::int as n from public.attendance_punches where id = $1", [pid])).n).toBe(0);
    const del = await su<{ after: { reason: string }; actor_id: string }>(
      "select after, actor_id from public.audit_log where entity = 'attendance_punches' and entity_id = $1 and action = 'delete'",
      [pid],
    );
    expect(del).toEqual({ after: { reason: "Marked by mistake" }, actor_id: u.owner });
  });

  it("a direct update with a reason is allowed and marks the row as admin", async () => {
    await as(u.owner, "update public.attendance_punches set punched_at = punched_at - interval '5 minutes', reason = 'Clock fix' where id = $1", [id.punchA]);
    expect(await su("select source, reason, created_by from public.attendance_punches where id = $1", [id.punchA])).toEqual({
      source: "admin",
      reason: "Clock fix",
      created_by: u.sA,
    });
  });

  it("a student cannot use the admin correction", async () => {
    await fails(u.sA, "select public.correct_punch($1, public.today_ist() - 2, true, 'Self service')", [id.eA], /not allowed|permission/);
  });
});

describe("attendance % per mode and eligibility overrides", () => {
  beforeAll(async () => {
    // A: punched today (above) + days 9..5 ago by admin = 6. B: none.
    for (const d of [9, 8, 7, 6, 5]) await as(u.owner, "select public.correct_punch($1, public.today_ist() - $2::int, true, 'Paper register')", [id.eA, d]);
    // One live session today, A present, B absent (used in session mode).
    id.session = await val<string>(
      u.owner,
      "insert into public.track_entries (batch_id, held_on, kind, title, published_at) values ($1, public.today_ist(), 'session', 'Live class', now()) returning id",
      [id.batch],
    );
    await db.query("insert into public.attendance (track_entry_id, enrollment_id, mark) values ($1, $2, 'present'), ($1, $3, 'absent')", [id.session, id.eA, id.eB]);
    await db.query("update public.org_settings set min_attendance_pct = 75, min_task_pct = 0, min_eod_pct = 0 where id = 1");
  });

  it("punch: punched class days of the class days due (today counts once punched or once the window closed)", async () => {
    await mode("punch");
    await windowOpen(true);
    expect(await stats(id.eA)).toMatchObject({ attendance_mode: "punch", marked: 10, present: 6, attendance_pct: 60 });
    expect(await stats(id.eB)).toMatchObject({ marked: 9, present: 0, attendance_pct: 0 });
    await windowOpen(false);
    // Outside the window: before it today is not due yet; after it, it is. Either way B's due is 9 or 10.
    expect([9, 10]).toContain((await stats(id.eB)).marked);
    await windowOpen(true);
  });

  it("session: marked live sessions, as before", async () => {
    await mode("session");
    expect(await stats(id.eA)).toMatchObject({ attendance_mode: "session", marked: 1, present: 1, attendance_pct: 100 });
    expect(await stats(id.eB)).toMatchObject({ marked: 1, present: 0, attendance_pct: 0 });
  });

  it("off: no attendance %, and attendance does not block eligibility", async () => {
    await mode("off");
    expect(await stats(id.eA)).toMatchObject({ attendance_mode: "off", marked: 0, present: 0, attendance_pct: null, eligible: true });
    expect((await stats(id.eB)).eligible).toBe(true);
  });

  it("uses the batch minimum attendance when set, else the org setting", async () => {
    await mode("punch");
    expect(await stats(id.eA)).toMatchObject({ att_min_pct: 75, eligible: false }); // 60 < 75
    await db.query("update public.batches set min_attendance_pct = 50 where id = $1", [id.batch]);
    expect(await stats(id.eA)).toMatchObject({ att_min_pct: 50, eligible: true });
    expect((await stats(id.eB)).eligible).toBe(false); // 0 < 50
  });

  it("uses the batch minimum timesheet % when set, else the org setting", async () => {
    // A has no timesheet entries: 0 %. Org minimum 0 → fine; batch minimum 50 → not eligible.
    expect(await stats(id.eA)).toMatchObject({ eod_min_pct: 0, eligible: true });
    await db.query("update public.batches set min_eod_pct = 50 where id = $1", [id.batch]);
    expect(await stats(id.eA)).toMatchObject({ eod_min_pct: 50, eligible: false });
    await db.query("update public.batches set min_eod_pct = null, min_attendance_pct = null where id = $1", [id.batch]);
    await db.query("update public.org_settings set min_attendance_pct = 75, min_task_pct = 70, min_eod_pct = 70 where id = 1");
  });
});

describe("timesheet: always editable unless the batch closes it", () => {
  it("the student writes and edits a timesheet days later (no 12:00 rule)", async () => {
    id.old = await val<string>(u.sA, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist() - 8, $2) returning id", [
      id.eA,
      SUMMARY,
    ]);
    await as(u.sA, "update public.daily_reports set hours = 3 where id = $1", [id.old]);
    const editable = await val<{ editable: boolean; timesheet_open_until: string | null }>(u.sA, "select public.get_my_today($1, public.today_ist() - 8)", [id.eA]);
    expect(editable).toMatchObject({ editable: true, timesheet_open_until: null });
    await fails(u.sA, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist() + 1, $2)", [id.eA, SUMMARY], /future/);
  });

  it("is closed after timesheet_open_until, open again when it moves", async () => {
    await db.query("update public.batches set timesheet_open_until = public.today_ist() - 1 where id = $1", [id.batch]);
    await fails(u.sA, "update public.daily_reports set hours = 4 where id = $1", [id.old], /closed/);
    await fails(u.sA, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist() - 7, $2)", [id.eA, SUMMARY], /closed/);
    await fails(u.sA, "insert into public.daily_report_items (report_id, track_entry_id) values ($1, $2)", [id.old, id.session], /closed/);
    expect((await val<{ editable: boolean }>(u.sA, "select public.get_my_today($1)", [id.eA])).editable).toBe(false);
    // Admin feedback still works on a closed timesheet.
    await as(u.owner, "update public.daily_reports set feedback = 'Good', reviewed_at = now() where id = $1", [id.old]);

    await db.query("update public.batches set timesheet_open_until = public.today_ist() where id = $1", [id.batch]);
    await as(u.sA, "update public.daily_reports set hours = 4 where id = $1", [id.old]);
  });

  it("stays open after the enrolment is completed, but not before it is active", async () => {
    await db.query("update public.batches set timesheet_open_until = null where id = $1", [id.batch]);
    await db.query("update public.enrollments set status = 'completed' where id = $1", [id.eA]);
    await as(u.sA, "update public.daily_reports set blockers = 'None' where id = $1", [id.old]);
    await fails(u.sA, PUNCH, [id.eA], /active/);
    await fails(u.sC, "insert into public.daily_reports (enrollment_id, report_date, summary) values ($1, public.today_ist(), $2)", [id.eC, SUMMARY], /active/);
  });
});
