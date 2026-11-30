/**
 * Step G – daily cron (docs/19 §9): run_daily_cron() / daily_job_at() and the cron_runs log,
 * in supabase/migrations/20261128000012_cron_digest.sql.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};
const HASH = "b".repeat(64);

type Row = Record<string, unknown>;
type Run = { run_id: string; ok: boolean; error: string | null; steps: Record<string, number | string> };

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

/** The cron route's call: run_daily_cron() as the service role. */
const cron = (on?: string) =>
  asService(db, async () =>
    (await db.query<{ r: Run }>(on ? "select public.run_daily_cron($1::date) as r" : "select public.run_daily_cron() as r", on ? [on] : [])).rows[0].r,
  );

/** Everything the daily job may change, as one comparable value. */
const snapshot = () =>
  su<{ s: string }>(`select concat_ws('|',
      (select string_agg(id::text || status::text, ',' order by id) from public.batches),
      (select string_agg(id::text || status::text, ',' order by id) from public.enrollments),
      (select string_agg(id::text || amount_inr || status::text, ',' order by id) from public.money_entries),
      (select string_agg(id::text || coalesce(revoked_at::text, '-'), ',' order by id) from public.invitations),
      (select string_agg(id::text || coalesce(ip_hash, '-'), ',' order by id) from public.verification_scans)) as s`);

const status = (table: "batches" | "enrollments", rowId: string) =>
  val<string>(u.owner, `select status::text from public.${table} where id = $1`, [rowId]);

const draft = (type: string, student: string, enrollment: string, name: string) =>
  val<string>(u.owner,
    `insert into public.documents (type, template_id, student_id, enrollment_id, data)
     values ($1::public.doc_type, (select id from public.document_templates where type = $1::public.doc_type and active), $2, $3,
             jsonb_build_object('name', $4::text, 'programme', 'AI Automation, 30 days', 'email', 'hidden@qf.test'))
     returning id`, [type, student, enrollment, name]);

async function issueAndAccept(type: string, student: string, user: string, enrollment: string, name: string) {
  const d = await draft(type, student, enrollment, name);
  await as(u.owner, "select public.issue_document($1, $2)", [d, HASH]);
  await as(user, "select public.accept_document($1, $2, 'I agree')", [d, name]);
}

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  await db.query("insert into public.invitations (email, role) values ('admin2@qf.test', 'admin')");
  u.admin2 = await createUser(db, "admin2@qf.test", "Admin Two");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1)", [u.owner]);

  const plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  // started before the 1st of this month, whatever today is
  id.past = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 40, 20)", [plan]);
  id.today = await val<string>(u.owner, "select public.create_batch($1, public.today_ist(), 20)", [plan]);
  id.future = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() + 10, 20)", [plan]);

  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  id.sC = await mk("Isha Desai", "sc@qf.test");
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
  u.sB = await createUser(db, "sb@qf.test", "Aman Patel");
  u.sC = await createUser(db, "sc@qf.test", "Isha Desai");

  id.eA = await val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [id.sA, id.past]);
  id.eB = await val<string>(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, (select id from public.programs where code = 'basic'))", [id.sB, id.future]);
  id.eC = await val<string>(u.owner, "select public.assign_student($1, $2, 'stipend', null, null, 5000, 'email 12 Nov')", [id.sC, id.past]);

  // clean-up candidates: one expired invitation, one scan IP hash older than a year
  await db.query("insert into public.invitations (email, role, expires_at) values ('late@qf.test', 'student', now() - interval '1 day')");
  await db.query("insert into public.verification_scans (method, result, ip_hash, at) values ('qr', 'not_found', 'deadbeef', now() - interval '400 days')");
  await db.query("insert into public.verification_scans (method, result, ip_hash) values ('qr', 'not_found', 'cafef00d')");
});

describe("run_daily_cron", () => {
  it("is for the service role and owners only, and never for a future day", async () => {
    await fails(u.admin2, "select public.run_daily_cron()", [], /not allowed/);
    await fails(u.sA, "select public.run_daily_cron()", [], /not allowed/);
    await fails(null, "select public.run_daily_cron()", [], /permission denied/);
    await fails(u.owner, "select public.run_daily_cron(public.today_ist() + 1)", [], /future/);
    expect(await val<number>(u.owner, "select count(*)::int from public.cron_runs")).toBe(0);
  });

  it("starts batches on their start date (not before) and logs the run", async () => {
    const r = await cron();
    expect(r.ok).toBe(true);
    expect(r.steps.batches_started).toBe(2);
    expect(await status("batches", id.past)).toBe("running");
    expect(await status("batches", id.today)).toBe("running");
    expect(await status("batches", id.future)).toBe("planned");
    expect(r.steps.invitations_expired).toBe(1);
    expect(r.steps.scan_ips_cleared).toBe(1);
    expect(await val(u.owner, "select count(*)::int from public.verification_scans where ip_hash is not null")).toBe(1);

    const log = (await as<Row>(u.owner, "select ran_on = public.today_ist() as today, ok, finished_at is not null as finished, steps, error from public.cron_runs where id = $1", [r.run_id]))[0];
    expect(log).toMatchObject({ today: true, ok: true, finished: true, error: null });
    expect((log.steps as Row).batches_started).toBe(2);
  });

  it("activates an enrolment only once started and offer, T&C and consent are all accepted", async () => {
    await issueAndAccept("offer", id.sA, u.sA, id.eA, "Riya Shah");
    await issueAndAccept("tnc", id.sA, u.sA, id.eA, "Riya Shah");
    expect((await cron()).steps.enrolments_activated).toBe(0);
    expect(await status("enrollments", id.eA)).toBe("assigned");

    await issueAndAccept("consent", id.sA, u.sA, id.eA, "Riya Shah");
    for (const t of ["offer", "tnc", "consent"]) {
      await issueAndAccept(t, id.sB, u.sB, id.eB, "Aman Patel"); // all accepted, but the batch starts in 10 days
      await issueAndAccept(t, id.sC, u.sC, id.eC, "Isha Desai");
    }
    const r = await cron();
    expect(r.steps.enrolments_activated).toBe(2);
    expect(await status("enrollments", id.eA)).toBe("active");
    expect(await status("enrollments", id.eC)).toBe("active");
    expect(await status("enrollments", id.eB)).toBe("assigned");
  });

  it("is idempotent: a second run on the same day changes nothing more", async () => {
    await cron();
    const before = (await snapshot()).s;
    const runs = await val<number>(u.owner, "select count(*)::int from public.cron_runs");
    const r = await cron();
    expect(r.ok).toBe(true);
    expect(r.steps).toMatchObject({ batches_started: 0, enrolments_activated: 0, stipend_rows: 0, invitations_expired: 0, scan_ips_cleared: 0 });
    expect((await snapshot()).s).toBe(before);
    expect(await val<number>(u.owner, "select count(*)::int from public.cron_runs")).toBe(runs + 1); // only the log grows
  });

  it("creates stipend rows on the 1st, once, for active stipend enrolments only", async () => {
    const first = await val<string>(u.owner, "select to_char(date_trunc('month', public.today_ist()), 'YYYY-MM-DD')");
    const isFirstToday = (await val<string>(u.owner, "select to_char(public.today_ist(), 'YYYY-MM-DD')")) === first;
    const r = await cron(first);
    // if today is the 1st, the earlier runs already created the row
    expect(r.steps.stipend_rows).toBe(isFirstToday ? 0 : 1);
    expect((await cron(first)).steps.stipend_rows).toBe(0);
    const rows = await as<Row>(u.owner,
      "select enrollment_id, amount_inr, status::text, period_month::text from public.money_entries where category = 'stipend'");
    expect(rows).toEqual([{ enrollment_id: id.eC, amount_inr: 5000, status: "expected", period_month: first }]);
  });

  it("keeps daily_job() working for owners", async () => {
    const r = await val<Row>(u.owner, "select public.daily_job()");
    expect(r).toMatchObject({ batches_started: 0, enrolments_activated: 0 });
    await fails(u.admin2, "select public.daily_job()", [], /not allowed/);
  });
});

describe("cron_runs and digest settings", () => {
  it("lets admins read the run log; students see nothing and cannot write", async () => {
    expect((await as(u.admin2, "select id from public.cron_runs")).length).toBeGreaterThan(0);
    expect(await as(u.sA, "select id from public.cron_runs")).toHaveLength(0);
    await fails(u.owner, "insert into public.cron_runs (ran_on) values (current_date)", [], /permission denied/);
    await fails(null, "select id from public.cron_runs", [], /permission denied/);
  });

  it("keeps the digest off by default and stores no recipient list", async () => {
    expect(await val(u.owner, "select digest_enabled from public.org_settings where id = 1")).toBe(false);
    await fails(u.owner, "select digest_to from public.org_settings where id = 1", [], /digest_to/);
    await as(u.owner, "update public.org_settings set digest_enabled = true where id = 1");
    expect(await val(u.owner, "select digest_enabled from public.org_settings where id = 1")).toBe(true);
  });
});
