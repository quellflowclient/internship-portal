/**
 * Pending small fixes (docs/23 §8): new_plan_share_token() and the PR track code for project certificates.
 * Migration: supabase/migrations/20261202000004_pending_fixes.sql.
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
async function fails(user: string | null, sql: string, params: unknown[], re: RegExp) {
  await expect(as(user, sql, params)).rejects.toThrow(re);
}
const val = async <T>(user: string | null, sql: string, params: unknown[] = []) =>
  Object.values((await as<Row>(user, sql, params))[0] ?? {})[0] as T;
const shared = (token: string) => val<Row | null>(null, "select public.get_shared_course_plan($1)", [token]);

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  await db.query("insert into public.invitations (email, role) values ('admin2@qf.test', 'admin')");
  u.admin2 = await createUser(db, "admin2@qf.test", "Admin Two");
  u.stranger = await createUser(db, "nobody@qf.test", "Nobody");
  await db.query("insert into public.signatories (name, title, profile_id) values ('Owner One', 'Partner', $1)", [u.owner]);

  const plan = (
    await db.query<{ id: string; share_token: string }>(
      "select p.id, p.share_token from public.course_plans p join public.courses c on c.id = p.course_id where c.code = 'AA' and p.duration_days = 30",
    )
  ).rows[0];
  id.plan = plan.id;
  id.token = plan.share_token;

  id.student = await val<string>(u.owner, "select public.create_student('Riya Shah', 'pr@qf.test', '+919876500000', 'LD College')");
  id.project = await val<string>(u.owner, "insert into public.projects (name, kind) values ('Portal', 'internal') returning id");
  await as(u.owner, "insert into public.project_members (project_id, student_id, role) values ($1, $2, 'builder')", [id.project, id.student]);
});

describe("new_plan_share_token", () => {
  it("gives the plan a new 32-hex token; the old link stops working and the new one works", async () => {
    expect(await shared(id.token)).not.toBeNull();
    const tok = await val<string>(u.admin2, "select public.new_plan_share_token($1)", [id.plan]);
    expect(tok).toMatch(/^[0-9a-f]{32}$/);
    expect(tok).not.toBe(id.token);
    expect(await val(u.owner, "select share_token from public.course_plans where id = $1", [id.plan])).toBe(tok);
    expect(await shared(id.token)).toBeNull();
    expect(await shared(tok)).not.toBeNull();
    id.token = tok;
  });

  it("is refused to non-admins and anon", async () => {
    await fails(u.stranger, "select public.new_plan_share_token($1)", [id.plan], /not allowed/);
    await fails(null, "select public.new_plan_share_token($1)", [id.plan], /permission denied/);
    expect(await val(u.owner, "select share_token from public.course_plans where id = $1", [id.plan])).toBe(id.token);
  });

  it("says so when the plan does not exist", async () => {
    await fails(u.owner, "select public.new_plan_share_token($1)", [crypto.randomUUID()], /Plan not found/);
  });
});

describe("issue_document track code", () => {
  it("numbers project certificates with track PR", async () => {
    const d = await val<string>(
      u.owner,
      `insert into public.documents (type, template_id, student_id, project_id, data)
       values ('project_certificate', (select id from public.document_templates where type = 'project_certificate' and active), $1, $2,
               jsonb_build_object('name', 'Riya Shah', 'project', 'Portal')) returning id`,
      [id.student, id.project],
    );
    const r = await val<{ number: string }>(u.owner, "select public.issue_document($1, $2)", [d, HASH]);
    expect(r.number).toMatch(/^QF-PRC-\d{4}-PR-\d{4}$/);
    expect(r.number).not.toContain("-CO-");
  });

  it("previews the project certificate number with PR", async () => {
    const code = await val<string>(u.owner, "select public.preview_code('doc:project_certificate', '{\"TRACK\":\"PR\"}'::jsonb)");
    expect(code).toMatch(/^QF-PRC-.+-PR-\d{4}$/);
  });
});
