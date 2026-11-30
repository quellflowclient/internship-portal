/**
 * Plan library (docs/22 §10): course_plans.batch_use / share, get_shared_course_plan(),
 * create_batch refusing reference plans, source_template_id and batch_plan_changes().
 * Migration: supabase/migrations/20261128000013_plan_library.sql.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, createDb, createUser } from "./harness";

let db: PGlite;
const u: Record<string, string> = {};
const id: Record<string, string> = {};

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

type Shared = {
  course: string;
  code: string;
  duration_days: number;
  summary: string | null;
  version: number | null;
  items: Row[];
} | null;
const shared = (user: string | null, token: string) => val<Shared>(user, "select public.get_shared_course_plan($1)", [token]);
const changes = (batch: string) => val<number | null>(u.owner, "select public.batch_plan_changes($1)", [batch]);

beforeAll(async () => {
  db = await createDb();
  u.owner = await createUser(db, "owner@qf.test", "Owner");
  await db.query("select public.bootstrap_owner('owner@qf.test')");
  u.stranger = await createUser(db, "nobody@qf.test", "Nobody");
  const planOf = async (code: string, days: number) =>
    (await su<{ id: string; share_token: string }>(
      "select p.id, p.share_token from public.course_plans p join public.courses c on c.id = p.course_id where c.code = $1 and p.duration_days = $2",
      [code, days],
    ));
  const aa = await planOf("AA", 30);
  id.aa30 = aa.id;
  id.aaToken = aa.share_token;
  const qa = await planOf("QA", 30);
  id.qa30 = qa.id;
  id.qaToken = qa.share_token;
  await db.query("update public.course_plans set summary = 'Build real automations in 30 days.' where id = $1", [id.aa30]);
  await db.query(
    "update public.plan_template_items set description = 'Install the tools', resources = '[{\"label\":\"Guide\",\"url\":\"https://example.com/guide\"}]'::jsonb, duration_min = 60 where seq = 1 and template_id = (select id from public.plan_templates where course_plan_id = $1 and active)",
    [id.aa30],
  );
});

describe("course_plans library columns", () => {
  it("every plan has a 32-hex share token, runs batches and is shared by default", async () => {
    const rows = await as<{ share_token: string; batch_use: string; share_enabled: boolean }>(
      u.owner, "select share_token, batch_use, share_enabled from public.course_plans");
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.share_token).toMatch(/^[0-9a-f]{32}$/);
      expect(r.batch_use).toBe("batches");
      expect(r.share_enabled).toBe(true);
    }
    expect(new Set(rows.map((r) => r.share_token)).size).toBe(rows.length);
  });

  it("only accepts 'batches' or 'reference'", async () => {
    await fails(u.owner, "update public.course_plans set batch_use = 'other' where id = $1", [id.qa30], /check/);
  });
});

describe("get_shared_course_plan", () => {
  it("works without sign-in and returns course, duration, summary and Day N items", async () => {
    const p = await shared(null, id.aaToken);
    expect(p).toMatchObject({ course: "AI Automation", code: "AA", duration_days: 30, summary: "Build real automations in 30 days.", version: 1 });
    expect(p!.items).toHaveLength(21);
    expect(p!.items[0]).toEqual({
      week: 1,
      day: 1,
      kind: "session",
      title: "Kick-off and tools setup",
      description: "Install the tools",
      resources: [{ label: "Guide", url: "https://example.com/guide" }],
      duration_min: 60,
    });
  });

  it("returns no fee, no ids and no dates", async () => {
    const p = await shared(null, id.aaToken);
    const text = JSON.stringify(p);
    expect(Object.keys(p!).sort()).toEqual(["code", "course", "duration_days", "items", "summary", "version"]);
    for (const it of p!.items) expect(Object.keys(it).sort()).toEqual(["day", "description", "duration_min", "kind", "resources", "title", "week"]);
    expect(text).not.toMatch(/fee_|"fee|4999|_id"|"id"|date"|_at"/); // ("feedback" is a title word)
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/); // no uuid anywhere
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/); // no dates anywhere
    expect(text).not.toContain(id.aaToken);
  });

  it("returns an empty item list for a plan without a template", async () => {
    const p = await shared(null, id.qaToken);
    expect(p).toMatchObject({ code: "QA", version: null, items: [] });
  });

  it("returns null for a malformed or unknown token", async () => {
    expect(await shared(null, "not-a-token")).toBeNull();
    expect(await shared(null, id.aaToken.toUpperCase())).toBeNull();
    expect(await shared(null, `${id.aaToken}' or '1'='1`)).toBeNull();
    expect(await shared(null, "0".repeat(32))).toBeNull();
  });

  it("returns null when sharing is off, then works again when it is back on", async () => {
    await as(u.owner, "update public.course_plans set share_enabled = false where id = $1", [id.aa30]);
    expect(await shared(null, id.aaToken)).toBeNull();
    await as(u.owner, "update public.course_plans set share_enabled = true where id = $1", [id.aa30]);
    expect(await shared(null, id.aaToken)).not.toBeNull();
  });

  it("returns null for an inactive plan", async () => {
    await as(u.owner, "update public.course_plans set active = false where id = $1", [id.qa30]);
    expect(await shared(null, id.qaToken)).toBeNull();
    await as(u.owner, "update public.course_plans set active = true where id = $1", [id.qa30]);
  });

  it("still shares a reference-only plan", async () => {
    await as(u.owner, "update public.course_plans set batch_use = 'reference' where id = $1", [id.qa30]);
    expect(await shared(null, id.qaToken)).toMatchObject({ code: "QA" });
  });

  it("gives anon no table access to course plans", async () => {
    await fails(null, "select fee_inr from public.course_plans", [], /permission denied/);
  });
});

describe("create_batch and the library", () => {
  it("refuses a reference-only plan", async () => {
    await fails(u.owner, "select public.create_batch($1, '2026-12-07', 20)", [id.qa30], /reference only/);
    expect(await val<number>(u.owner, "select count(*)::int from public.batches where course_plan_id = $1", [id.qa30])).toBe(0);
  });

  it("records the library version and item it copied from", async () => {
    id.batch = await val<string>(u.owner, "select public.create_batch($1, '2026-12-07', 20)", [id.aa30]);
    const bp = await su<{ id: string; source_template_id: string; active_tpl: string }>(
      "select bp.id, bp.source_template_id, (select id from public.plan_templates where course_plan_id = $2 and active) as active_tpl from public.batch_plans bp where bp.batch_id = $1",
      [id.batch, id.aa30],
    );
    expect(bp.source_template_id).toBe(bp.active_tpl);
    id.bp = bp.id;
    const linked = await val<number>(u.owner,
      "select count(*)::int from public.batch_plan_items i join public.plan_template_items t on t.id = i.source_item_id and t.seq = i.seq where i.batch_plan_id = $1",
      [id.bp]);
    expect(linked).toBe(21);
  });

  it("leaves source_template_id empty when the plan has no template", async () => {
    await as(u.owner, "update public.course_plans set batch_use = 'batches' where id = $1", [id.qa30]);
    id.qaBatch = await val<string>(u.owner, "select public.create_batch($1, '2026-12-07', 20)", [id.qa30]);
    expect(await val<string | null>(u.owner, "select source_template_id from public.batch_plans where batch_id = $1", [id.qaBatch])).toBeNull();
    expect(await changes(id.qaBatch)).toBeNull();
  });
});

describe("batch_plan_changes", () => {
  const item = (seq: number) => su<{ id: string }>("select id from public.batch_plan_items where batch_plan_id = $1 and seq = $2", [id.bp, seq]);

  it("is 0 right after the copy", async () => {
    expect(await changes(id.batch)).toBe(0);
  });

  it("counts a changed title, kind or date once per item; a skip or description edit is not a change", async () => {
    const one = await item(1);
    const two = await item(2);
    const three = await item(3);
    const four = await item(4);
    await as(u.owner, "update public.batch_plan_items set title = 'Kick-off' where id = $1", [one.id]);
    expect(await changes(id.batch)).toBe(1);
    await as(u.owner, "update public.batch_plan_items set kind = 'task', title = 'Triggers lab' where id = $1", [two.id]);
    expect(await changes(id.batch)).toBe(2);
    await as(u.owner, "update public.batch_plan_items set planned_date = planned_date + 1 where id = $1", [three.id]);
    expect(await changes(id.batch)).toBe(3);
    await as(u.owner, "update public.batch_plan_items set description = 'More notes', skipped_at = now(), skip_reason = 'Holiday' where id = $1", [four.id]);
    expect(await changes(id.batch)).toBe(3);
  });

  it("counts items added in the batch and library items removed from it", async () => {
    await as(u.owner,
      "insert into public.batch_plan_items (batch_plan_id, seq, week, planned_date, kind, title) values ($1, 22, 5, '2027-01-04', 'task', 'Extra lab')",
      [id.bp]);
    expect(await changes(id.batch)).toBe(4);
    const five = await item(5);
    await as(u.owner, "update public.batch_plan_items set deleted_at = now() where id = $1", [five.id]);
    expect(await changes(id.batch)).toBe(5);
  });

  it("counts a library edit made after the copy", async () => {
    await as(u.owner,
      "update public.plan_template_items set title = 'Quiz 2: APIs and JSON' where seq = 9 and template_id = (select source_template_id from public.batch_plans where id = $1)",
      [id.bp]);
    expect(await changes(id.batch)).toBe(6);
  });

  it("is for signed-in users only", async () => {
    await fails(null, "select public.batch_plan_changes($1)", [id.batch], /permission denied/);
  });
});

describe("add_tech_stack", () => {
  it("adds a course with reference-only 30/60/90 plans, fee 0, each with a share token", async () => {
    const course = await val<string>(u.owner, "select public.add_tech_stack('cy', ' Cyber Security ')");
    const rows = await as<{ duration_days: number; fee_inr: number; batch_use: string; share_token: string; code: string; name: string }>(u.owner,
      "select p.duration_days, p.fee_inr, p.batch_use, p.share_token, c.code, c.name from public.course_plans p join public.courses c on c.id = p.course_id where c.id = $1 order by p.duration_days",
      [course]);
    expect(rows.map((r) => r.duration_days)).toEqual([30, 60, 90]);
    expect(rows.every((r) => r.fee_inr === 0 && r.batch_use === "reference" && r.code === "CY" && r.name === "Cyber Security")).toBe(true);
    expect(rows.every((r) => /^[0-9a-f]{32}$/.test(r.share_token))).toBe(true);
  });

  it("refuses a used code, a bad code, a bad use and non-admins", async () => {
    await fails(u.owner, "select public.add_tech_stack('AA', 'Again')", [], /already used/);
    await fails(u.owner, "select public.add_tech_stack('ABC', 'Three letters')", [], /2 letters/);
    await fails(u.owner, "select public.add_tech_stack('ZZ', 'Zed', 'sometimes')", [], /how the plans are used/);
    await fails(u.stranger, "select public.add_tech_stack('ZY', 'Zed')", [], /not allowed/);
    await fails(null, "select public.add_tech_stack('ZY', 'Zed')", [], /permission denied/);
  });
});
