/**
 * Roadmap JSON replace (docs/22 §12.3) and the timesheet document (docs/22 §12.4).
 * Migration 20261201000003_roadmap_timesheet.sql: replace_library_roadmap, replace_batch_roadmap, get_batch_roadmap,
 * issue_timesheet, issue_my_timesheet, guard_documents (timesheet rules), QF-TMS numbering.
 *
 * Batches run every day of the week (no holidays), so class day N of a batch starting S is S + N - 1.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser, setRole } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};

type Row = Record<string, unknown>;
type Item = {
  seq: number;
  week: number;
  day: number;
  kind: string;
  title: string;
  description: string | null;
  duration_min: number | null;
  resources: { label: string; url: string }[];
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

const ALL_DAYS = "'[1,2,3,4,5,6,7]'::jsonb";
const item = (seq: number, day: number, title = `Session ${seq}`, kind = "session"): Item => ({
  seq,
  week: Math.ceil(day / 5),
  day,
  kind,
  title,
  description: null,
  duration_min: kind === "session" || kind === "test" ? 60 : null,
  resources: [],
});
const items = (n: number) => Array.from({ length: n }, (_, i) => item(i + 1, i + 1));
const json = (v: unknown) => JSON.stringify(v);

beforeAll(async () => {
  db = await createDb();
  await db.query("update public.org_settings set holidays = '[]'::jsonb, min_eod_pct = 70 where id = 1");
  u.owner = await createUser(db, "owner@qf.test", "Owner One");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  u.admin = await createUser(db, "admin@qf.test", "Admin Two");
  await setRole(db, u.admin, "admin");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1)", [u.owner]);

  id.plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "sb@qf.test", "Aman Patel");
});

/* ---------------------------------------------------------------- library */
describe("replace_library_roadmap", () => {
  it("is admin only", async () => {
    await fails(u.sA, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(items(3))], /not allowed|permission/);
    await fails(null, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(items(3))], /not allowed|permission/);
  });

  it("refuses items that break the hand-off rules, with the item number", async () => {
    const gap = [item(1, 1), item(3, 2)];
    await fails(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(gap)], /Item 2: seq must be 2/);
    const down = [item(1, 2), item(2, 1)];
    await fails(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(down)], /Item 2: day 1 comes after day 2/);
    const kind = [{ ...item(1, 1), kind: "lecture" }];
    await fails(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(kind)], /Item 1: kind/);
    const link = [{ ...item(1, 1), resources: [{ label: "Guide", url: "ftp://x" }] }];
    await fails(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(link)], /Item 1: every resource/);
    await fails(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json([item(1, 31)])], /past the length/);
    await fails(u.admin, "select public.replace_library_roadmap($1, '[]'::jsonb)", [id.plan], /no items/);
  });

  it("replaces the active template in place: matched items keep their id, extra ones are removed", async () => {
    // A batch copied before the replace keeps its links to the library items it came from.
    id.oldBatch = await val<string>(u.owner, `select public.create_batch($1, public.today_ist() + 30, 20, null, ${ALL_DAYS})`, [id.plan]);
    const before = await as<{ id: string; seq: number }>(
      u.admin,
      `select i.id, i.seq from public.plan_template_items i join public.plan_templates t on t.id = i.template_id
        where t.course_plan_id = $1 and t.active order by i.day_offset, i.seq, i.id`,
      [id.plan],
    );
    expect(before.length).toBeGreaterThan(5);

    const next = items(5);
    next[1] = item(2, 2, "Same day, new title");
    const res = await val<Row>(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(next)]);
    expect(res).toMatchObject({ added: 0, removed: before.length - 5 });
    expect(res.changed).toBeGreaterThan(0);

    const after = await as<{ id: string; seq: number; title: string; day_offset: number; week: number }>(
      u.admin,
      `select i.id, i.seq, i.title, i.day_offset, i.week from public.plan_template_items i join public.plan_templates t on t.id = i.template_id
        where t.course_plan_id = $1 and t.active order by i.seq`,
      [id.plan],
    );
    expect(after.map((a) => a.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(after.map((a) => a.id)).toEqual(before.slice(0, 5).map((b) => b.id));
    expect(after[1].title).toBe("Same day, new title");
    const linked = await su<{ n: number }>(
      `select count(*)::int as n from public.batch_plan_items i join public.batch_plans p on p.id = i.batch_plan_id
        where p.batch_id = $1 and i.source_item_id is not null`,
      [id.oldBatch],
    );
    expect(linked.n).toBe(5);
  });

  it("adds items and reports nothing changed for the same roadmap", async () => {
    const res = await val<Row>(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json([...items(5).slice(0, 1), item(2, 2, "Same day, new title"), ...items(5).slice(2), item(6, 6), item(7, 7, "Final demo", "milestone")])]);
    expect(res).toMatchObject({ added: 2, changed: 0, removed: 0, unchanged: 5 });
  });
});

/* ---------------------------------------------------------------- batch */
describe("replace_batch_roadmap", () => {
  beforeAll(async () => {
    await val(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(items(6))]);
    id.batch = await val<string>(u.owner, `select public.create_batch($1, public.today_ist() - 9, 20, null, ${ALL_DAYS})`, [id.plan]);
    id.bp = (await su<{ id: string }>("select id from public.batch_plans where batch_id = $1", [id.batch])).id;
    await val(u.admin, "select public.publish_plan($1, 'v1')", [id.batch]);
    // A 7th item added in the batch after v1 (no history, never published).
    await as(u.admin, "insert into public.batch_plan_items (batch_plan_id, seq, week, planned_date, kind, title) values ($1, 7, 2, public.today_ist() - 3, 'task', 'Batch extra')", [id.bp]);
    const ids = await as<{ id: string }>(u.admin, "select id from public.batch_plan_items where batch_plan_id = $1 order by planned_date, seq", [id.bp]);
    id.i5 = ids[4].id;
    id.i6 = ids[5].id;
    id.i7 = ids[6].id;
    // History: a Daily entry on item 5, a timesheet tick on item 6.
    await db.query(
      "insert into public.track_entries (batch_id, plan_item_id, held_on, kind, title, published_at) values ($1, $2, public.today_ist() - 5, 'session', 'Session 5', now())",
      [id.batch, id.i5],
    );
    id.eA = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'Scholarship')", [id.sA, id.batch]);
    await db.query("update public.enrollments set status = 'active' where id = $1", [id.eA]);
    const rep = await su<{ id: string }>(
      "insert into public.daily_reports (enrollment_id, report_date, summary, hours) values ($1, public.today_ist() - 4, 'Worked through session six and its task.', 2) returning id",
      [id.eA],
    );
    await db.query("insert into public.daily_report_items (report_id, plan_item_id) values ($1, $2)", [rep.id, id.i6]);
    await db.query("update public.batch_plans set has_unpublished_changes = false where id = $1", [id.bp]);
  });

  it("exports the roadmap in the hand-off shape with history flags (admin only)", async () => {
    const r = await val<{ course_code: string; duration_days: number; items: (Item & { has_history: boolean; moves: boolean })[] }>(
      u.admin,
      "select public.get_batch_roadmap($1)",
      [id.batch],
    );
    expect(r).toMatchObject({ course_code: "AA", duration_days: 30 });
    expect(r.items.map((i) => i.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.items.map((i) => i.day)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(r.items.map((i) => i.has_history)).toEqual([false, false, false, false, true, true, false]);
    expect(r.items.every((i) => i.moves === false)).toBe(true);
    await fails(u.sA, "select public.get_batch_roadmap($1)", [id.batch], /not allowed|permission/);
  });

  it("is admin only", async () => {
    await fails(u.sA, "select public.replace_batch_roadmap($1, $2::jsonb)", [id.batch, json(items(3))], /not allowed|permission/);
  });

  it("updates, recalculates dates, soft-deletes items with history, hard-deletes the rest and marks the plan dirty", async () => {
    expect((await su<{ d: boolean }>("select has_unpublished_changes as d from public.batch_plans where id = $1", [id.bp])).d).toBe(false);
    const next = [item(1, 1), item(2, 2, "Renamed session"), item(3, 4), item(4, 4, "Homework", "task")];
    const res = await val<Row>(u.admin, "select public.replace_batch_roadmap($1, $2::jsonb)", [id.batch, json(next)]);
    // Item 7 was never published and has no history: hard delete. Items 5 and 6 have history: soft delete.
    expect(res).toMatchObject({ added: 0, changed: 3, removed: 3, soft_deleted: 2, hard_deleted: 1, unchanged: 1, after_end: 0 });

    const live = await as<{ seq: number; title: string; kind: string; ok: boolean }>(
      u.admin,
      `select seq, title, kind::text, planned_date = (select start_date from public.batches where id = $2) + case seq when 3 then 3 when 4 then 3 else seq - 1 end as ok
         from public.batch_plan_items where batch_plan_id = $1 and deleted_at is null order by seq`,
      [id.bp, id.batch],
    );
    expect(live.map((l) => l.title)).toEqual(["Session 1", "Renamed session", "Session 3", "Homework"]);
    expect(live.every((l) => l.ok)).toBe(true);

    const gone = await su<{ soft: number; hard: number; entry: string | null; ticks: number }>(
      `select (select count(*)::int from public.batch_plan_items where id = any($1) and deleted_at is not null) as soft,
              (select count(*)::int from public.batch_plan_items where id = $2) as hard,
              (select plan_item_id::text from public.track_entries where plan_item_id = $3) as entry,
              (select count(*)::int from public.daily_report_items where plan_item_id = $4) as ticks`,
      [[id.i5, id.i6], id.i7, id.i5, id.i6],
    );
    expect(gone).toEqual({ soft: 2, hard: 0, entry: id.i5, ticks: 1 });
    expect((await su<{ d: boolean }>("select has_unpublished_changes as d from public.batch_plans where id = $1", [id.bp])).d).toBe(true);
  });

  it("inserts new items and never hard-deletes a published item", async () => {
    await val(u.admin, "select public.publish_plan($1, 'v2')", [id.batch]);
    const six = [item(1, 1), item(2, 2, "Renamed session"), item(3, 4), item(4, 4, "Homework", "task"), item(5, 5), item(6, 6, "Demo", "milestone")];
    const added = await val<Row>(u.admin, "select public.replace_batch_roadmap($1, $2::jsonb)", [id.batch, json(six)]);
    expect(added).toMatchObject({ added: 2, changed: 0, removed: 0 });
    const newIds = await as<{ id: string; src: string | null }>(
      u.admin,
      "select id, source_item_id::text as src from public.batch_plan_items where batch_plan_id = $1 and deleted_at is null and seq in (5, 6)",
      [id.bp],
    );
    expect(newIds.every((r) => r.src === null)).toBe(true);

    // Item 4 is in published version 2 (no Daily entry, no tick): removing it keeps it as a soft delete.
    const res = await val<Row>(u.admin, "select public.replace_batch_roadmap($1, $2::jsonb)", [id.batch, json(six.slice(0, 3))]);
    expect(res).toMatchObject({ removed: 3, soft_deleted: 1, hard_deleted: 2 });
  });

  it("counts items whose day falls after the batch end", async () => {
    const res = await val<Row>(u.admin, "select public.replace_batch_roadmap($1, $2::jsonb)", [id.batch, json([item(1, 1), item(2, 31)])]);
    expect(res.after_end).toBe(1);
  });
});

/* ---------------------------------------------------------------- timesheet */
type TsDoc = { id: string; number: string; status: string; type: string; source: string; title: string; issue_note: string | null; supersedes_id: string | null };
const docRow = (docId: string) =>
  su<TsDoc>(
    "select id, number, status::text, type::text, data->>'source' as source, data->>'title' as title, issue_note, supersedes_id from public.documents where id = $1",
    [docId],
  );

describe("timesheet", () => {
  beforeAll(async () => {
    const mk = (name: string, email: string) =>
      val<string>(u.owner, "select public.create_student($1, $2, '+919876500001', 'LD College of Engineering')", [name, email]);
    id.sC = await mk("Kiran Rao", "sc@qf.test");
    id.sD = await mk("Meera Iyer", "sd@qf.test");
    u.sC = await createUser(db, "sc@qf.test", "Kiran Rao");
    u.sD = await createUser(db, "sd@qf.test", "Meera Iyer");
    await val(u.admin, "select public.replace_library_roadmap($1, $2::jsonb)", [id.plan, json(items(9))]);
    id.tBatch = await val<string>(u.owner, `select public.create_batch($1, public.today_ist() - 9, 20, null, ${ALL_DAYS})`, [id.plan]);
    id.tA = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'Scholarship')", [id.sC, id.tBatch]);
    id.tB = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', p_free_reason => 'Scholarship')", [id.sD, id.tBatch]);
    await db.query("update public.enrollments set status = 'active' where id = any($1)", [[id.tA, id.tB]]);
    for (const d of [9, 8, 7, 6, 5, 2, 1]) {
      await db.query(
        "insert into public.daily_reports (enrollment_id, report_date, summary, hours) values ($1, public.today_ist() - $2::int, 'Built two flows and tested them end to end.', 2)",
        [id.tA, d],
      );
    }
    for (const d of [9, 8]) {
      await db.query(
        "insert into public.daily_reports (enrollment_id, report_date, summary, hours) values ($1, public.today_ist() - $2::int, 'Built two flows and tested them end to end.', 2)",
        [id.tB, d],
      );
    }
  });

  it("numbers timesheets QF-TMS-{AY}-{TRACK}-{SEQ:4} and supersedes the previous one", async () => {
    const ay = (await su<{ ay: string }>("select public.academic_year_label(now()) as ay")).ay;
    const a = await val<{ id: string; number: string }>(u.owner, "select public.issue_timesheet($1)", [id.tA]);
    expect(a.number).toBe(`QF-TMS-${ay}-AA-0001`);
    expect(await docRow(a.id)).toMatchObject({ status: "issued", type: "timesheet", source: "log", title: "Internship timesheet", issue_note: null });
    const b = await val<{ id: string; number: string }>(u.owner, "select public.issue_timesheet($1)", [id.tA]);
    expect(b.number).toBe(`QF-TMS-${ay}-AA-0002`);
    expect((await docRow(a.id)).status).toBe("superseded");
    expect((await docRow(b.id)).supersedes_id).toBe(a.id);

    const data = await su<{ data: Row }>("select data from public.documents where id = $1", [b.id]);
    expect(JSON.stringify(data.data)).not.toMatch(/"fee"|fee_inr|price|amount|₹/i);
    expect(data.data).toMatchObject({ name: "Kiran Rao", batch: expect.any(String), signatory: "Owner One", source: "log" });
    id.lastLog = b.id;
  });

  it("is admin only, needs the admin's own signature, and a reason to fill from the roadmap", async () => {
    await fails(u.sC, "select public.issue_timesheet($1)", [id.tA], /not allowed|permission/);
    await fails(u.admin, "select public.issue_timesheet($1)", [id.tA], /No signature is linked/);
    await fails(u.owner, "select public.issue_timesheet($1, true)", [id.tA], /reason/);
    await fails(u.owner, "select public.issue_timesheet($1, true, '  ')", [id.tA], /reason/);
  });

  it("fills days from the roadmap with a reason: labelled title, reason saved and logged", async () => {
    const r = await val<{ id: string }>(u.owner, "select public.issue_timesheet($1, true, 'College needs a full log')", [id.tA]);
    const d = await docRow(r.id);
    expect(d).toMatchObject({ source: "log+plan", issue_note: "College needs a full log" });
    expect(d.title).toBe("Internship timesheet (prepared from the assigned roadmap)");
    const plan = await su<{ n: number }>(
      "select count(*)::int as n from public.documents, jsonb_array_elements(data #> '{report,days}') x where id = $1 and x->>'source' = 'plan'",
      [r.id],
    );
    expect(plan.n).toBe(2);
    const act = await su<{ n: number }>(
      "select count(*)::int as n from public.activities where enrollment_id = $1 and outcome = 'College needs a full log'",
      [id.tA],
    );
    expect(act.n).toBeGreaterThan(0);
  });

  it("lets a student issue their own-log timesheet once eligible, and reuses it while the log is unchanged", async () => {
    // The log is the same as in the admin's own-log timesheet: that one is handed back.
    const same = await val<{ id: string; reused: boolean }>(u.sC, "select public.issue_my_timesheet($1)", [id.tA]);
    expect(same).toMatchObject({ id: id.lastLog, reused: true });

    await db.query(
      "insert into public.daily_reports (enrollment_id, report_date, summary, hours) values ($1, public.today_ist() - 3, 'Fixed the bugs found in review and wrote notes.', 3)",
      [id.tA],
    );
    const fresh = await val<{ id: string; number: string; reused: boolean }>(u.sC, "select public.issue_my_timesheet($1)", [id.tA]);
    expect(fresh.reused).toBe(false);
    expect(await docRow(fresh.id)).toMatchObject({ status: "issued", source: "log", issue_note: null, supersedes_id: id.lastLog });
    expect((await docRow(id.lastLog)).status).toBe("superseded");
    const again = await val<{ id: string; reused: boolean }>(u.sC, "select public.issue_my_timesheet($1)", [id.tA]);
    expect(again).toMatchObject({ id: fresh.id, reused: true });
    // The student can read it (own, issued).
    const mine = await as<{ id: string }>(u.sC, "select id from public.documents where id = $1", [fresh.id]);
    expect(mine).toHaveLength(1);
  });

  it("refuses students below the minimum, other students' enrolments and admins", async () => {
    await fails(u.sD, "select public.issue_my_timesheet($1)", [id.tB], /opens when at least 70%/);
    await fails(u.sD, "select public.issue_my_timesheet($1)", [id.tA], /not allowed/);
    await fails(u.owner, "select public.issue_my_timesheet($1)", [id.tA], /not allowed/);
    await fails(u.sC, "select public.timesheet_number('AA')", [], /permission denied/);
    await fails(u.sC, "select public.make_timesheet($1, true, 'x', null)", [id.tA], /permission denied/);
  });
});

/* ---------------------------------------------------------------- guard */
describe("guard_documents: timesheet rules", () => {
  const draft = async (enrollment: string | null, data: Row) => {
    const tpl = (await su<{ id: string }>("select id from public.document_templates where type = 'timesheet' and active")).id;
    return (await su<{ id: string }>(
      "insert into public.documents (type, template_id, student_id, enrollment_id, data) values ('timesheet', $1, $2, $3, $4::jsonb) returning id",
      [tpl, id.sC, enrollment, JSON.stringify(data)],
    )).id;
  };
  const issueAs = async (userId: string, docId: string) => {
    // Superuser connection (no RLS) with the caller's id, so the trigger's is_admin() sees that user.
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId]);
    try {
      await db.query(
        `update public.documents set status = 'issued', number = 'T-' || left(id::text, 8), verify_token = repeat('a', 32) || left(replace(id::text, '-', ''), 8),
                content_hash = repeat('0', 64), issued_at = now() where id = $1`,
        [docId],
      );
    } finally {
      await db.query("select set_config('request.jwt.claim.sub', '', false)");
    }
  };

  it("needs an enrolment of the student", async () => {
    const d = await draft(null, { source: "log" });
    await expect(issueAs(u.owner, d)).rejects.toThrow(/needs an enrolment/);
  });

  it("needs an admin and a reason when the data includes roadmap days", async () => {
    const planData = { source: "log+plan", report: { days: [{ date: "2026-12-01", source: "plan" }] } };
    const noNote = await draft(id.tA, planData);
    await expect(issueAs(u.owner, noNote)).rejects.toThrow(/prepared from the roadmap/);

    const sneaky = await draft(id.tA, { source: "log", report: { days: [{ date: "2026-12-01", source: "plan" }] } });
    await db.query("update public.documents set issue_note = 'Reason' where id = $1", [sneaky]);
    await expect(issueAs(u.sC, sneaky)).rejects.toThrow(/prepared from the roadmap/);

    const ok = await draft(id.tA, planData);
    await db.query("update public.documents set issue_note = 'College asked' where id = $1", [ok]);
    await issueAs(u.admin, ok);
    expect((await docRow(ok)).status).toBe("issued");
  });

  it("lets an own-log timesheet through for any issuer path", async () => {
    const d = await draft(id.tA, { source: "log", report: { days: [{ date: "2026-12-01", source: "eod" }] } });
    await issueAs(u.sC, d);
    expect((await docRow(d)).status).toBe("issued");
  });
});
