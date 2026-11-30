/**
 * docs/22 §12.5 – HTML document designs.
 * supabase/migrations/20261202000001_doc_kpi_submission.sql and 20261202000002_html_documents.sql.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};
const HASH = "c".repeat(64);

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

const draft = (type: string, student: string, enrollment: string | null) =>
  val<string>(u.owner,
    `insert into public.documents (type, template_id, student_id, enrollment_id, data)
     values ($1::public.doc_type, (select id from public.document_templates where type = $1::public.doc_type and active), $2, $3,
             jsonb_build_object('name', 'Test', 'design', $1::text, 'fields', jsonb_build_object('candidateName', 'Test')))
     returning id`, [type, student, enrollment]);
const issue = (user: string, doc: string) => val<{ number: string }>(user, "select public.issue_document($1, $2)", [doc, HASH]);

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  await db.query("insert into public.invitations (email, role) values ('admin2@qf.test', 'admin')");
  u.admin2 = await createUser(db, "admin2@qf.test", "Admin Two");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1), ('Admin Two', 'Partner', $2)", [u.owner, u.admin2]);

  const plan = (await su<{ id: string }>(
    "select p.id from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
  )).id;
  id.batch = await val<string>(u.owner, "select public.create_batch($1, public.today_ist() - 5, 20)", [plan]);
  const mk = (name: string, email: string) =>
    val<string>(u.owner, "select public.create_student($1, $2, '+919876500000', 'LD College of Engineering')", [name, email]);
  id.sA = await mk("Riya Shah", "sa@qf.test");
  id.sB = await mk("Aman Patel", "sb@qf.test");
  id.eA = await val<string>(u.owner, "select public.assign_student($1, $2, 'free', null, 'Friend of the team')", [id.sA, id.batch]);
  u.sA = await createUser(db, "sa@qf.test", "Riya Shah");
});

describe("organisation details on documents", () => {
  it("adds tagline (with a default) and phone; saved values stay", async () => {
    const o = await su<{ tagline: string; address: string; contact_email: string; contact_phone: string | null }>(
      "select tagline, address, contact_email, contact_phone from public.org_settings where id = 1",
    );
    expect(o.tagline).toBe("Build Beyond Limits.");
    expect(o.address).toMatch(/Surendranagar/); // the seeded address is not overwritten
    expect(o.contact_email).toBe("contact@quellflow.com");
    expect(o.contact_phone).toBeNull();
  });

  it("only an owner can change them; students can read them for their own documents", async () => {
    await as(u.owner, "update public.org_settings set contact_phone = '+918160781716', tagline = 'Build Beyond Limits.' where id = 1");
    expect(await as(u.admin2, "update public.org_settings set tagline = 'x' where id = 1 returning id")).toHaveLength(0);
    expect(await val<string>(u.sA, "select contact_phone from public.org_settings where id = 1")).toBe("+918160781716");
    await fails(u.owner, "update public.org_settings set tagline = repeat('x', 81) where id = 1", [], /check constraint/);
  });
});

describe("KPI assessment and project submission", () => {
  it("have templates and numbering", async () => {
    const rows = (await db.query<{ type: string; title: string }>(
      "select type::text, title from public.document_templates where type in ('kpi_assessment', 'project_submission') and active order by type",
    )).rows;
    expect(rows).toEqual([
      { type: "kpi_assessment", title: "Internship KPI assessment" },
      { type: "project_submission", title: "Final project submission" },
    ]);
  });

  it("need an enrolment of the same student", async () => {
    const none = await draft("kpi_assessment", id.sA, null);
    await fails(u.admin2, "select public.issue_document($1, $2)", [none, HASH], /KPI assessment needs an enrolment/);
    const other = await draft("project_submission", id.sB, id.eA);
    await fails(u.admin2, "select public.issue_document($1, $2)", [other, HASH], /project submission needs an enrolment/);
  });

  it("are issued by any admin with their own numbers", async () => {
    expect((await issue(u.admin2, await draft("kpi_assessment", id.sA, id.eA))).number).toMatch(/^QF-KPI-\d{4}-AA-0001$/);
    expect((await issue(u.admin2, await draft("project_submission", id.sA, id.eA))).number).toMatch(/^QF-PSR-\d{4}-AA-0001$/);
  });

  it("issued design snapshots are frozen like every document", async () => {
    const d = await draft("kpi_assessment", id.sA, id.eA);
    await issue(u.owner, d);
    await fails(u.owner, "update public.documents set data = data || '{\"fields\": {}}' where id = $1", [d], /frozen/);
  });
});
