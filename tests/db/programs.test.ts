/**
 * docs/22 §11.1 – Programs (pricing tiers).
 * supabase/migrations/20261130000001_doc_course_cert.sql and 20261130000002_programs.sql.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};
const p: Record<string, string> = {};
const HASH = "b".repeat(64);

type Row = Record<string, unknown>;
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

const draft = (type: string, student: string, enrollment: string, note: string | null = null) =>
  val<string>(u.owner,
    `insert into public.documents (type, template_id, student_id, enrollment_id, issue_note, data)
     values ($1::public.doc_type, (select id from public.document_templates where type = $1::public.doc_type and active), $2, $3, $4,
             jsonb_build_object('name', 'Test'))
     returning id`, [type, student, enrollment, note]);
const issue = (user: string, doc: string) => val<{ number: string }>(user, "select public.issue_document($1, $2)", [doc, HASH]);

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  await db.query("insert into public.invitations (email, role) values ('admin2@qf.test', 'admin')");
  u.admin2 = await createUser(db, "admin2@qf.test", "Admin Two");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1), ('Admin Two', 'Partner', $2)", [u.owner, u.admin2]);

  for (const r of (await db.query<{ code: string; id: string }>("select code, id from public.programs")).rows) p[r.code] = r.id;

  const plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  id.batch = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 5, 20)", [plan]);

  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  id.sC = await mk("Isha Desai", "sc@qf.test");
  id.sD = await mk("Om Prajapati", "sd@qf.test");
  id.sE = await mk("Zara Khan", "se@qf.test");
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
});

describe("programs seed", () => {
  it("has Basic, Complete and Mentorship with prices, badges and entitlements", async () => {
    const rows = await as<{ code: string; name: string; price_inr: number; badge: string; best_for: string; n: number; project: string; exp: boolean }>(
      u.admin2,
      `select code, name, price_inr, badge, best_for, cardinality(benefits) as n, entitlements ->> 'project' as project,
              (entitlements ->> 'experience_letter')::boolean as exp
         from public.programs order by sort`,
    );
    expect(rows.map((r) => [r.code, r.name, r.price_inr, r.badge, r.project, r.exp])).toEqual([
      ["basic", "Basic Internship", 499, "Budget friendly", "none", false],
      ["complete", "Complete Internship", 1499, "Most popular", "ready_made", false],
      ["mentorship", "Mentorship Internship", 2999, "Guided support", "live", true],
    ]);
    expect(rows.every((r) => r.n >= 5 && r.best_for)).toBe(true);
    const all = await su<{ ok: boolean }>(
      "select bool_and((entitlements ->> 'course_certificate')::boolean and (entitlements ->> 'internship_certificate')::boolean) as ok from public.programs",
    );
    expect(all.ok).toBe(true);
  });

  it("refuses unknown entitlement keys and project values", async () => {
    await fails(u.owner, "update public.programs set entitlements = entitlements || '{\"free_lunch\": true}' where id = $1", [p.basic], /check constraint/);
    await fails(u.owner, "update public.programs set entitlements = entitlements || '{\"project\": \"maybe\"}' where id = $1", [p.basic], /check constraint/);
  });

  it("any admin can edit a program; students and anon cannot", async () => {
    await as(u.admin2, "update public.programs set tagline = 'Self-paced learning and basic documents' where id = $1", [p.basic]);
    expect(await val<string>(u.owner, "select tagline from public.programs where id = $1", [p.basic])).toBe("Self-paced learning and basic documents");
    expect(await as(u.sA, "update public.programs set price_inr = 1 where id = $1 returning id", [p.basic])).toHaveLength(0);
    await fails(null, "select * from public.programs", [], /permission denied/);
  });
});

describe("paid students need a program", () => {
  it("refuses paid without a program, accepts it with one", async () => {
    await fails(u.owner, "select public.assign_student($1, $2, 'paid')", [id.sA, id.batch], /Pick a program/);
    id.eA = await val<string>(u.owner,
      "select public.assign_student($1, $2, 'paid', null, null, null, null, null, $3)", [id.sA, id.batch, p.complete]);
    expect(await val<string>(u.owner, "select program_id from public.enrollments where id = $1", [id.eA])).toBe(p.complete);
  });

  it("free and stipend may go without a program (legacy callers keep working)", async () => {
    id.eB = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', null, 'Friend of the team')", [id.sB, id.batch]);
    id.eC = await val<string>(u.owner, "select public.assign_student($1, $2, 'stipend', null, null, 5000, 'email')", [id.sC, id.batch]);
    expect(await val<string | null>(u.owner, "select program_id from public.enrollments where id = $1", [id.eB])).toBeNull();
  });

  it("refuses an inactive program", async () => {
    await as(u.owner, "update public.programs set active = false where id = $1", [p.basic]);
    await fails(u.owner, "select public.assign_student($1, $2, 'paid', null, null, null, null, null, $3)", [id.sD, id.batch, p.basic], /not offered/);
    await as(u.owner, "update public.programs set active = true where id = $1", [p.basic]);
  });

  it("refuses turning an enrolment paid without a program", async () => {
    await fails(u.owner, "update public.enrollments set type = 'paid', fee_inr = 499, change_reason = 'Upgrade' where id = $1", [id.eB], /Pick a program/);
  });

  it("lets older paid enrolments (no program) keep changing status", async () => {
    id.legacy = await val<string>(u.owner,
      "select public.assign_student($1, $2, 'paid', null, null, null, null, null, $3)", [id.sE, id.batch, p.basic]);
    await db.exec("alter table public.enrollments disable trigger enrollments_guard");
    await db.query("update public.enrollments set program_id = null where id = $1", [id.legacy]);
    await db.exec("alter table public.enrollments enable trigger enrollments_guard");
    await as(u.owner, "update public.enrollments set status = 'active' where id = $1", [id.legacy]);
    expect(await val<string>(u.owner, "select status::text from public.enrollments where id = $1", [id.legacy])).toBe("active");
  });
});

describe("fee snapshot", () => {
  it("is the program price at assignment", async () => {
    expect(await val<number>(u.owner, "select fee_inr from public.enrollments where id = $1", [id.eA])).toBe(1499);
  });

  it("can be lowered by the admin and does not follow later price changes", async () => {
    id.eD = await val<string>(u.owner,
      "select public.assign_student($1, $2, 'paid', 999, null, null, null, null, $3)", [id.sD, id.batch, p.mentorship]);
    expect(await val<number>(u.owner, "select fee_inr from public.enrollments where id = $1", [id.eD])).toBe(999);
    await as(u.owner, "update public.programs set price_inr = 1599 where id = $1", [p.complete]);
    expect(await val<number>(u.owner, "select fee_inr from public.enrollments where id = $1", [id.eA])).toBe(1499);
    await as(u.owner, "update public.programs set price_inr = 1499 where id = $1", [p.complete]);
  });
});

describe("students never read the price", () => {
  it("reads their own program and benefits through v_my_programs only", async () => {
    const rows = await as<{ code: string; name: string; benefits: string[] }>(u.sA, "select code, name, benefits from public.v_my_programs");
    expect(rows).toHaveLength(1);
    expect(rows[0].code).toBe("complete");
    expect(rows[0].benefits).toContain("Project PPT");
    await fails(u.sA, "select price_inr from public.v_my_programs", [], /price_inr/);
    expect(await as(u.sA, "select price_inr from public.programs")).toHaveLength(0);
  });
});

describe("program changes", () => {
  it("need a reason and are logged", async () => {
    await fails(u.owner, "update public.enrollments set program_id = $2 where id = $1", [id.eA, p.mentorship], /reason is required/);
    await as(u.owner, "update public.enrollments set program_id = $2, change_reason = 'Wants a mentor' where id = $1", [id.eA, p.mentorship]);
    const rows = await as<{ change: string; from_value: string; to_value: string; reason: string }>(u.owner,
      "select change, from_value, to_value, reason from public.enrollment_changes where enrollment_id = $1 and change = 'program'", [id.eA]);
    expect(rows).toEqual([{ change: "program", from_value: "complete", to_value: "mentorship", reason: "Wants a mentor" }]);
  });
});

describe("course completion certificate", () => {
  it("has a template and numbering", async () => {
    const t = await su<{ title: string; body: string }>("select title, body from public.document_templates where type = 'course_certificate' and active");
    expect(t.title).toBe("Course completion certificate");
    for (const k of ["{name}", "{programme}", "{start_date}", "{end_date}", "[Wording pending owner approval]"]) expect(t.body).toContain(k);
  });

  it("needs a completed enrolment; an owner can issue it early only with a reason", async () => {
    const d = await draft("course_certificate", id.sB, id.eB);
    await fails(u.admin2, "select public.issue_document($1, $2)", [d, HASH], /needs a completed enrolment/);
    await fails(u.owner, "select public.issue_document($1, $2)", [d, HASH], /needs a completed enrolment/);
    const early = await draft("course_certificate", id.sB, id.eB, "Finished all modules early");
    await fails(u.admin2, "select public.issue_document($1, $2)", [early, HASH], /needs a completed enrolment/);
    expect((await issue(u.owner, early)).number).toMatch(/^QF-CRS-\d{4}-AA-0001$/);
  });

  it("is issued by any admin once the enrolment is completed", async () => {
    await as(u.owner, "update public.enrollments set status = 'active' where id = $1", [id.eA]);
    await as(u.owner, "update public.enrollments set status = 'completed', result_note = 'Completed' where id = $1", [id.eA]);
    const d = await draft("course_certificate", id.sA, id.eA);
    expect((await issue(u.admin2, d)).number).toMatch(/^QF-CRS-\d{4}-AA-0002$/);
  });
});

describe("experience letter", () => {
  it("is allowed with the experience_letter entitlement (Mentorship)", async () => {
    const d = await draft("experience", id.sD, id.eD);
    expect((await issue(u.admin2, d)).number).toMatch(/^QF-EXP-/);
  });

  it("is allowed for a stipend enrolment without a program", async () => {
    const d = await draft("experience", id.sC, id.eC);
    expect((await issue(u.admin2, d)).number).toMatch(/^QF-EXP-/);
  });

  it("is refused otherwise; an owner can override with a reason", async () => {
    const d = await draft("experience", id.sB, id.eB);
    await fails(u.admin2, "select public.issue_document($1, $2)", [d, HASH], /experience letter needs/);
    await fails(u.owner, "select public.issue_document($1, $2)", [d, HASH], /experience letter needs/);
    const over = await draft("experience", id.sB, id.eB, "Worked on a client project for 3 months");
    await fails(u.admin2, "select public.issue_document($1, $2)", [over, HASH], /experience letter needs/);
    expect((await issue(u.owner, over)).number).toMatch(/^QF-EXP-/);
  });
});
